-- Suken Beje MySQL / MariaDB Schema
-- Run this in cPanel -> phpMyAdmin -> SQL tab before starting the Node.js app.

CREATE TABLE IF NOT EXISTS users (
  uid VARCHAR(64) PRIMARY KEY,
  full_name VARCHAR(255) NOT NULL DEFAULT '',
  phone_number VARCHAR(32) UNIQUE,
  email VARCHAR(255) UNIQUE,
  active_shop_id VARCHAR(64),
  preferred_locale VARCHAR(16) NOT NULL DEFAULT 'en',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS otp_codes (
  id VARCHAR(64) PRIMARY KEY,
  channel ENUM('email', 'sms') NOT NULL,
  target VARCHAR(255) NOT NULL,
  code_hash VARCHAR(128) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  consumed TINYINT(1) NOT NULL DEFAULT 0,
  attempts INT NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_otp_target_created (channel, target, created_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS shops (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  shop_type VARCHAR(64) NOT NULL,
  owner_id VARCHAR(64) NOT NULL,
  phone_number VARCHAR(32),
  address VARCHAR(255),
  default_low_stock_threshold INT NOT NULL DEFAULT 5,
  currency_code VARCHAR(16) NOT NULL DEFAULT 'ETB',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  FOREIGN KEY (owner_id) REFERENCES users(uid)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS shop_members (
  shop_id VARCHAR(64) NOT NULL,
  uid VARCHAR(64) NOT NULL,
  role ENUM('owner', 'inventory_manager', 'sales_person') NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  display_name VARCHAR(255),
  phone_number VARCHAR(32),
  email VARCHAR(255),
  joined_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (shop_id, uid),
  FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE,
  FOREIGN KEY (uid) REFERENCES users(uid) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS categories (
  id VARCHAR(64) PRIMARY KEY,
  shop_id VARCHAR(64) NOT NULL,
  name VARCHAR(255) NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_categories_shop (shop_id, sort_order, name),
  FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS products (
  id VARCHAR(64) PRIMARY KEY,
  shop_id VARCHAR(64) NOT NULL,
  name VARCHAR(255) NOT NULL,
  sku VARCHAR(128),
  category_id VARCHAR(64) NOT NULL,
  category_name VARCHAR(255) NOT NULL DEFAULT '',
  brand VARCHAR(128),
  cost_price_minor BIGINT NOT NULL DEFAULT 0,
  selling_price_minor BIGINT NOT NULL DEFAULT 0,
  quantity DOUBLE NOT NULL DEFAULT 0,
  min_stock DOUBLE NOT NULL DEFAULT 5,
  unit VARCHAR(32) NOT NULL DEFAULT 'pcs',
  image_url TEXT,
  barcode VARCHAR(128),
  variants JSON NOT NULL,
  attributes JSON NOT NULL,
  expiry_date DATETIME(3),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_products_shop_name (shop_id, name),
  FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS stock_movements (
  id VARCHAR(64) PRIMARY KEY,
  shop_id VARCHAR(64) NOT NULL,
  product_id VARCHAR(64) NOT NULL,
  product_name VARCHAR(255) NOT NULL,
  type ENUM('initial', 'restock', 'adjustment', 'sale', 'return') NOT NULL,
  quantity_delta DOUBLE NOT NULL,
  previous_quantity DOUBLE NOT NULL,
  new_quantity DOUBLE NOT NULL,
  reason TEXT,
  actor_id VARCHAR(64) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_movements_shop_prod (shop_id, product_id, created_at DESC),
  FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS sales (
  id VARCHAR(64) PRIMARY KEY,
  shop_id VARCHAR(64) NOT NULL,
  receipt_number VARCHAR(64) NOT NULL,
  subtotal_minor BIGINT NOT NULL,
  discount_minor BIGINT NOT NULL DEFAULT 0,
  total_amount_minor BIGINT NOT NULL,
  total_cogs_minor BIGINT NOT NULL,
  gross_profit_minor BIGINT NOT NULL,
  payment_method VARCHAR(32) NOT NULL,
  customer_name VARCHAR(255),
  notes TEXT,
  sold_by VARCHAR(64) NOT NULL,
  sold_by_name VARCHAR(255),
  status ENUM('completed', 'refunded', 'voided') NOT NULL DEFAULT 'completed',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_sales_shop_created (shop_id, created_at DESC),
  FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS sale_items (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  sale_id VARCHAR(64) NOT NULL,
  product_id VARCHAR(64) NOT NULL,
  product_name VARCHAR(255) NOT NULL,
  unit VARCHAR(32) NOT NULL,
  quantity DOUBLE NOT NULL,
  selling_price_minor BIGINT NOT NULL,
  cost_price_minor BIGINT NOT NULL,
  INDEX idx_sale_items_sale (sale_id),
  FOREIGN KEY (sale_id) REFERENCES sales(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS expenses (
  id VARCHAR(64) PRIMARY KEY,
  shop_id VARCHAR(64) NOT NULL,
  title VARCHAR(255) NOT NULL,
  category VARCHAR(128) NOT NULL,
  amount_minor BIGINT NOT NULL,
  notes TEXT,
  incurred_at DATETIME(3) NOT NULL,
  recorded_by VARCHAR(64) NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_expenses_shop_incurred (shop_id, incurred_at DESC),
  FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS expense_reminders (
  id VARCHAR(64) PRIMARY KEY,
  shop_id VARCHAR(64) NOT NULL,
  title VARCHAR(255) NOT NULL,
  category VARCHAR(128) NOT NULL,
  amount_minor BIGINT NOT NULL,
  day_of_month INT NOT NULL,
  next_due_date DATE NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  last_paid_year_month VARCHAR(16),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_reminders_shop_due (shop_id, next_due_date),
  FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS loans (
  id VARCHAR(64) PRIMARY KEY,
  shop_id VARCHAR(64) NOT NULL,
  product_id VARCHAR(64) NOT NULL,
  product_name VARCHAR(255) NOT NULL,
  unit VARCHAR(32) NOT NULL,
  quantity DOUBLE NOT NULL,
  cost_price_minor BIGINT NOT NULL,
  agreed_unit_price_minor BIGINT NOT NULL,
  agreed_total_minor BIGINT NOT NULL,
  borrower_shop_name VARCHAR(255) NOT NULL,
  borrower_phone VARCHAR(32),
  notes TEXT,
  status ENUM('lent', 'paid', 'returned') NOT NULL DEFAULT 'lent',
  lent_by VARCHAR(64) NOT NULL,
  lent_by_name VARCHAR(255),
  payment_method VARCHAR(32),
  sale_id VARCHAR(64),
  lent_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  settled_at DATETIME(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_loans_shop_lent (shop_id, lent_at DESC),
  FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS invitations (
  id VARCHAR(64) PRIMARY KEY,
  shop_id VARCHAR(64) NOT NULL,
  shop_name VARCHAR(255) NOT NULL,
  phone_number VARCHAR(32),
  email VARCHAR(255),
  role ENUM('owner', 'inventory_manager', 'sales_person') NOT NULL,
  invited_by VARCHAR(64) NOT NULL,
  status ENUM('pending', 'accepted', 'declined', 'revoked') NOT NULL DEFAULT 'pending',
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  INDEX idx_invitations_target (status, phone_number, email),
  FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS invitation_codes (
  invitation_id VARCHAR(64) PRIMARY KEY,
  code_hash VARCHAR(128) NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  consumed TINYINT(1) NOT NULL DEFAULT 0,
  attempts INT NOT NULL DEFAULT 0,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (invitation_id) REFERENCES invitations(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS audit_logs (
  id VARCHAR(64) PRIMARY KEY,
  shop_id VARCHAR(64) NOT NULL,
  actor_id VARCHAR(64) NOT NULL,
  action VARCHAR(128) NOT NULL,
  target_id VARCHAR(64),
  metadata JSON NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  INDEX idx_audit_shop_created (shop_id, created_at DESC),
  FOREIGN KEY (shop_id) REFERENCES shops(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
