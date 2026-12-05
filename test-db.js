require('dotenv').config();

const { pool } = require('./src/db');

async function testConnection() {
    try {
        const connection = await pool.getConnection();

        console.log('Successfully connected to local MySQL!');

        const [rows] = await connection.query('SHOW TABLES');

        console.log('Database tables:', rows);

        connection.release();
    } catch (error) {
        console.error('Database connection failed:', error.message);
    } finally {
        await pool.end();
    }
}

testConnection();