import pool from '../config/db.js';
import bcrypt from 'bcryptjs';

async function initDatabase() {
  const client = await pool.connect();

  try {
    console.log('🚀 Начало инициализации базы данных...');

    // Создание таблицы пользователей
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY,
        phone VARCHAR(50) UNIQUE NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        first_name VARCHAR(100) NOT NULL,
        last_name VARCHAR(100) NOT NULL,
        patronymic VARCHAR(100),
        full_name VARCHAR(255) NOT NULL,
        role VARCHAR(50) NOT NULL CHECK (role IN ('admin', 'kpp', 'patrol')),
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✅ Таблица users создана');

    // Создание таблицы контрольных точек (QR коды)
    await client.query(`
      CREATE TABLE IF NOT EXISTS checkpoints (
        id SERIAL PRIMARY KEY,
        name VARCHAR(255) NOT NULL,
        description TEXT,
        latitude DECIMAL(10, 8) NOT NULL,
        longitude DECIMAL(11, 8) NOT NULL,
        radius_meters INTEGER DEFAULT 50,
        qr_code_data TEXT UNIQUE NOT NULL,
        checkpoint_type VARCHAR(50) NOT NULL CHECK (checkpoint_type IN ('kpp', 'patrol')),
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✅ Таблица checkpoints создана');

    // Создание таблицы смен (оставляем для совместимости)
    await client.query(`
      CREATE TABLE IF NOT EXISTS shifts (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        shift_date DATE NOT NULL,
        shift_start TIME NOT NULL,
        shift_end TIME NOT NULL,
        is_active BOOLEAN DEFAULT true,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, shift_date, shift_start)
      );
    `);
    console.log('✅ Таблица shifts создана');

    // Создание таблицы сканирований
    await client.query(`
      CREATE TABLE IF NOT EXISTS scans (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        checkpoint_id INTEGER REFERENCES checkpoints(id) ON DELETE CASCADE,
        scan_time TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        latitude DECIMAL(10, 8) NOT NULL,
        longitude DECIMAL(11, 8) NOT NULL,
        distance_meters DECIMAL(10, 2),
        is_valid BOOLEAN DEFAULT true,
        shift_id INTEGER REFERENCES shifts(id),
        notes TEXT
      );
    `);
    console.log('✅ Таблица scans создана');

    // Создание таблицы GPS треков
    await client.query(`
      CREATE TABLE IF NOT EXISTS gps_tracks (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        shift_id INTEGER REFERENCES shifts(id) ON DELETE CASCADE,
        latitude DECIMAL(10, 8) NOT NULL,
        longitude DECIMAL(11, 8) NOT NULL,
        accuracy DECIMAL(10, 2),
        speed DECIMAL(10, 2),
        recorded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      );
    `);
    console.log('✅ Таблица gps_tracks создана');

    // Создание таблицы активных сессий патрулирования
    await client.query(`
      CREATE TABLE IF NOT EXISTS patrol_sessions (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
        shift_id INTEGER REFERENCES shifts(id) ON DELETE CASCADE,
        session_start TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        session_end TIMESTAMP,
        is_active BOOLEAN DEFAULT true,
        total_distance_meters DECIMAL(10, 2) DEFAULT 0
      );
    `);
    console.log('✅ Таблица patrol_sessions создана');

    // Создание индексов для оптимизации запросов
    await client.query('CREATE INDEX IF NOT EXISTS idx_scans_user_id ON scans(user_id);');
    await client.query('CREATE INDEX IF NOT EXISTS idx_scans_checkpoint_id ON scans(checkpoint_id);');
    await client.query('CREATE INDEX IF NOT EXISTS idx_scans_scan_time ON scans(scan_time);');
    await client.query('CREATE INDEX IF NOT EXISTS idx_gps_tracks_user_id ON gps_tracks(user_id);');
    await client.query('CREATE INDEX IF NOT EXISTS idx_gps_tracks_recorded_at ON gps_tracks(recorded_at);');
    await client.query('CREATE INDEX IF NOT EXISTS idx_shifts_user_id ON shifts(user_id);');
    await client.query('CREATE INDEX IF NOT EXISTS idx_shifts_date ON shifts(shift_date);');
    console.log('✅ Индексы созданы');

    // Администратор по умолчанию — только для пустой установки (если в базе нет ни одного админа).
    // Тестовых сотрудников с известными паролями больше не создаём.
    const adminExists = await client.query("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1");
    if (adminExists.rows.length === 0) {
      const initialPassword = process.env.INITIAL_ADMIN_PASSWORD || 'admin123';
      const adminPassword = await bcrypt.hash(initialPassword, 10);
      await client.query(`
        INSERT INTO users (phone, password_hash, first_name, last_name, patronymic, full_name, role)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        ON CONFLICT (phone) DO NOTHING;
      `, ['+998901234567', adminPassword, 'Админ', 'Администратор', 'Системович', 'Администратор Админ Системович', 'admin']);
      console.log('✅ Создан первый администратор +998901234567 — смените пароль после входа');
    }

    // Создание тестовых контрольных точек (только если таблица пуста)
    const checkCP = await client.query('SELECT id FROM checkpoints LIMIT 1');
    if (checkCP.rows.length === 0) {
      const checkpoints = [
        { name: 'КПП Главный вход', lat: 55.751244, lng: 37.618423, type: 'kpp' },
        { name: 'КПП Восточный', lat: 55.752244, lng: 37.620423, type: 'kpp' },
        { name: 'Точка патруля #1', lat: 55.753244, lng: 37.619423, type: 'patrol' },
        { name: 'Точка патруля #2', lat: 55.750244, lng: 37.617423, type: 'patrol' },
        { name: 'Точка патруля #3', lat: 55.749244, lng: 37.619923, type: 'patrol' }
      ];

      for (const cp of checkpoints) {
        const qrData = `CP-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
        await client.query(`
            INSERT INTO checkpoints (name, description, latitude, longitude, radius_meters, qr_code_data, checkpoint_type)
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            ON CONFLICT (qr_code_data) DO NOTHING;
          `, [cp.name, `Контрольная точка: ${cp.name}`, cp.lat, cp.lng, 50, qrData, cp.type]);
      }
      console.log('✅ Тестовые контрольные точки созданы');
    }

    console.log('\n🎉 Инициализация базы данных завершена успешно!');
  } catch (error) {
    console.error('❌ Ошибка при инициализации базы данных:', error);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

initDatabase().catch(console.error);
