# Suken Beje Backend (Node.js + MySQL on cPanel)

## 1. Create MySQL Database in cPanel
1. Open **cPanel → MySQL Databases** (or **Manage My Databases**).
2. Create a database (e.g. `cpaneluser_sukenbeje`).
3. Create a MySQL user with a strong password.
4. Under **Add User to Database**, assign the user to the database with **ALL PRIVILEGES**.
5. Open **cPanel → phpMyAdmin**, select your database, open the **SQL** tab, paste [`sql/schema.sql`](./sql/schema.sql), and click **Go**.
   If the database was already initialized, run [`sql/migrations/001_invitation_codes.sql`](./sql/migrations/001_invitation_codes.sql) to add one-time invitation-code storage.

## 2. Create Email Account for Email OTP
1. Open **cPanel → Email Accounts** and create `noreply@yourdomain.com`.
2. Note your SMTP host (`mail.yourdomain.com`), port (`465`), username, and password.

## 3. Deploy Node.js App in cPanel
1. Upload the `backend/` folder to your cPanel home directory (e.g. `/home/cpaneluser/suken-beje-backend`).
2. Copy `.env.example` to `.env` and fill in `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `JWT_SECRET`, and `SMTP_*`.
3. Open **cPanel → Setup Node.js App → Create Application**:
   - **Node.js version**: `18` or `20`
   - **Application mode**: `Production`
   - **Application root**: `suken-beje-backend`
   - **Application URL**: e.g. `api.yourdomain.com`
   - **Application startup file**: `server.js`
4. Click **Run NPM Install**, then **Restart**.
5. Test `https://api.yourdomain.com/api/health` — it should return `{"ok":true,...}`.

## 4. Activating Ethio Telecom SMS OTP Later
When your Ethio Telecom SMS gateway is active, set these in `.env` and restart the Node.js app:
```env
ETHIO_TELECOM_SMS_URL=https://your-ethio-telecom-gateway-endpoint
ETHIO_TELECOM_SMS_API_KEY=your_api_key
ETHIO_TELECOM_SMS_SENDER=SukenBeje
```
