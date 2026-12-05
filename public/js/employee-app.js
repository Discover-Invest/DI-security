// API Configuration
const API_BASE = window.location.origin + '/api';
let authToken = localStorage.getItem('authToken');
let currentUser = null;
let patrolSession = null;
let map = null;
let userMarker = null;
let checkpointMarkers = [];
let gpsWatchId = null;
let sessionInterval = null;
let scanCount = 0;
let territoryPolygon = []; // Охраняемая территория
let scanHistoryLimit = 5;

// Глобальная переменная для разблокировки звука
let audioUnlocked = false;

function unlockAudio() {
    if (audioUnlocked) return;

    // Создаем короткий "пустой" звук для разблокировки
    const silentAudio = new Audio('data:audio/wav;base64,UklGRigAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQQAAAAAAA==');
    silentAudio.play().then(() => {
        audioUnlocked = true;
        console.log('🔊 Звук разблокирован браузером');
        // Убираем слушатели
        document.removeEventListener('click', unlockAudio);
        document.removeEventListener('touchstart', unlockAudio);
    }).catch(e => console.warn('Не удалось разблокировать звук:', e));
}

// Добавляем слушатели на первое взаимодействие
document.addEventListener('click', unlockAudio);
document.addEventListener('touchstart', unlockAudio);



// Initialize app
document.addEventListener('DOMContentLoaded', () => {
    if (authToken) {
        loadUserData();
    } else {
        showScreen('login-screen');
    }

    setupEventListeners();
    registerServiceWorker();

    // Check network status
    window.addEventListener('online', updateNetworkStatus);
    window.addEventListener('offline', updateNetworkStatus);
    updateNetworkStatus();
});

function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
        navigator.serviceWorker.register('/sw.js')
            .then(reg => console.log('🚀 Service Worker зарегистрирован!', reg.scope))
            .catch(err => console.error('❌ Ошибка регистрация Service Worker:', err));
    }
}

function updateNetworkStatus() {
    const indicator = document.getElementById('offline-indicator');
    if (navigator.onLine) {
        indicator.style.display = 'none';
        syncOfflineData();
    } else {
        indicator.style.display = 'block';
    }
}

// Event Listeners
function setupEventListeners() {
    document.getElementById('login-form').addEventListener('submit', handleLogin);
    document.getElementById('logout-btn').addEventListener('click', handleLogout);
    document.getElementById('start-patrol-btn').addEventListener('click', startPatrolSession);
    document.getElementById('stop-patrol-btn').addEventListener('click', stopPatrolSession);
    document.getElementById('scan-qr-btn').addEventListener('click', openQRScanner);
    document.getElementById('close-scanner').addEventListener('click', closeQRScanner);
    document.getElementById('manual-qr-submit').addEventListener('click', submitManualQR);
    document.getElementById('loadMoreHistory').addEventListener('click', loadMoreHistory);


}

// ... existing code ...
function showScreen(screenId) {
    document.querySelectorAll('.screen').forEach(screen => {
        screen.classList.remove('active');
    });
    document.getElementById(screenId).classList.add('active');
}

function showError(elementId, message) {
    const errorEl = document.getElementById(elementId);
    errorEl.textContent = message;
    errorEl.classList.add('active');
    setTimeout(() => errorEl.classList.remove('active'), 5000);
}

// API Helper
async function apiRequest(endpoint, options = {}) {
    const headers = {
        'Content-Type': 'application/json',
        ...options.headers
    };

    if (authToken) {
        headers['Authorization'] = `Bearer ${authToken}`;
    }

    const response = await fetch(API_BASE + endpoint, {
        ...options,
        headers
    });

    let data = {};
    try {
        data = await response.json();
    } catch (e) {
        data = {};
    }

    if (!response.ok) {
        const err = new Error(data.error || (response.status >= 500 ? 'Сервер временно недоступен' : 'Ошибка запроса'));
        err.status = response.status;
        throw err;
    }

    return data;
}

// Authentication
async function handleLogin(e) {
    e.preventDefault();

    const phoneInput = document.getElementById('phone').value.replace(/\s/g, '');
    const phone = '+998' + phoneInput;
    const password = document.getElementById('password').value;

    try {
        const data = await apiRequest('/auth/login', {
            method: 'POST',
            body: JSON.stringify({ phone, password })
        });

        authToken = data.token;
        localStorage.setItem('authToken', authToken);
        currentUser = data.user;

        if (currentUser.role === 'admin') {
            console.log('👑 Админ вошел, перенаправляем...');
            window.location.replace('/admin.html');
            return;
        }

        showScreen('main-screen');
        initializeMainScreen();
    } catch (error) {
        showError('login-error', error.message);
    }
}

function handleLogout() {
    if (confirm('Вы уверены, что хотите выйти?')) {
        if (gpsWatchId) {
            navigator.geolocation.clearWatch(gpsWatchId);
        }
        if (sessionInterval) {
            clearInterval(sessionInterval);
        }

        localStorage.removeItem('authToken');
        authToken = null;
        currentUser = null;



        showScreen('login-screen');
        document.getElementById('login-form').reset();
    }
}

// Load User Data
async function loadUserData() {
    try {
        const data = await apiRequest('/auth/me');
        currentUser = data.user;

        if (currentUser.role === 'admin') {
            console.log('👑 Сессия админа активна, переход...');
            window.location.replace('/admin.html');
            return;
        }

        showScreen('main-screen');
        initializeMainScreen();
    } catch (error) {
        console.error('Failed to load user data:', error);
        localStorage.removeItem('authToken');
        authToken = null;
        showScreen('login-screen');
    }
}

// Initialize Main Screen
async function initializeMainScreen() {
    // Update user info
    const initials = currentUser.full_name.split(' ').map(n => n[0]).join('');
    document.getElementById('user-initials').textContent = initials;
    // Display only Last Name and First Name (first two words)
    const nameParts = currentUser.full_name.split(' ');
    const displayName = nameParts.length > 2 ? `${nameParts[0]} ${nameParts[1]}` : currentUser.full_name;
    document.getElementById('user-name').textContent = displayName;
    document.getElementById('user-role').textContent = getRoleLabel(currentUser.role);

    // Show patrol controls if user is patrol
    if (currentUser.role === 'patrol') {
        document.getElementById('patrol-controls').style.display = 'block';
        // Карта и сканер будут показаны только при активной сессии
        initializeMap();
    }

    // QR scanning is always enabled for authenticated users
    document.getElementById('scan-qr-btn').disabled = false;

    // Load checkpoints
    await loadCheckpoints();

    // Load territory
    await loadTerritory();

    // Load scan history
    scanHistoryLimit = 5;
    await loadScanHistory();

    // ПРОВЕРКА АКТИВНОЙ СЕССИИ (Восстановление состояния)
    await checkActiveSession();

    // Start realtime updates
    startRealtimeUpdates();


}

async function checkActiveSession() {
    console.log('🔍 Проверка активной сессии...');
    try {
        const data = await apiRequest('/gps/sessions?active_only=true');
        console.log('📡 Ответ сервера по сессиям:', data);

        const activeSessions = (data.sessions || []).filter(s => s.is_active);

        if (activeSessions.length > 0) {
            patrolSession = activeSessions[0];
            console.log('✅ Найдена активная сессия:', patrolSession.id);

            // Восстанавливаем счетчик сканов этой сессии
            scanCount = parseInt(patrolSession.scan_count) || 0;

            document.getElementById('session-scans').textContent = scanCount;
            document.getElementById('session-inactive').style.display = 'none';
            document.getElementById('session-active').style.display = 'block';
            document.getElementById('scanner-section').style.display = 'block';
            document.getElementById('map-section').style.display = 'block';

            // Запускаем GPS и Таймер (с учетом времени начала сессии)
            startGPSTracking();
            startSessionTimer(new Date(patrolSession.session_start));
        } else {
            console.log('ℹ️ Активных сессий нет');
            document.getElementById('session-inactive').style.display = 'block';
            document.getElementById('session-active').style.display = 'none';
            document.getElementById('scanner-section').style.display = 'none';
            document.getElementById('map-section').style.display = 'none';
        }
    } catch (error) {
        console.error('❌ Ошибка при проверке активной сессии:', error);
    }
}



function getRoleLabel(role) {
    const labels = {
        'admin': 'Администратор',
        'kpp': 'КПП',
        'patrol': 'Патруль'
    };
    return labels[role] || role;
}



// Patrol Session Management
async function startPatrolSession(isAuto = false) {
    const actuallyAuto = isAuto === true; // Проверка, что это не объект события
    try {
        const data = await apiRequest('/gps/session/start', {
            method: 'POST'
        });

        patrolSession = data.session;
        scanCount = 0;

        document.getElementById('session-inactive').style.display = 'none';
        document.getElementById('session-active').style.display = 'block';
        document.getElementById('scanner-section').style.display = 'block';
        document.getElementById('map-section').style.display = 'block';

        // Start GPS tracking
        startGPSTracking();

        // Start session timer
        startSessionTimer();

        if (!actuallyAuto) {
            showNotification('Патрулирование начато', 'success');
        }
    } catch (error) {
        console.warn('⚠️ Ошибка старта патруля:', error.message);

        // Если сессия уже активна - просто синхронизируем UI кнопкой
        if (error.message.includes('уже есть активная сессия')) {
            await checkActiveSession();
            return;
        }

        if (!actuallyAuto) {
            showNotification(error.message, 'error');
        }
    }
}

async function stopPatrolSession() {
    if (!confirm('Завершить патрулирование?')) {
        return;
    }

    try {
        await apiRequest('/gps/session/end', {
            method: 'POST'
        });

        patrolSession = null;

        document.getElementById('session-inactive').style.display = 'block';
        document.getElementById('session-active').style.display = 'none';
        document.getElementById('scanner-section').style.display = 'none';
        document.getElementById('map-section').style.display = 'none';

        // Stop GPS tracking
        if (gpsWatchId) {
            navigator.geolocation.clearWatch(gpsWatchId);
            gpsWatchId = null;
        }

        // Stop session timer
        if (sessionInterval) {
            clearInterval(sessionInterval);
            sessionInterval = null;
        }

        showNotification('Патрулирование завершено', 'success');
    } catch (error) {
        showNotification(error.message, 'error');
    }
}

function startSessionTimer(startTime = new Date()) {
    // Очищаем старый интервал если есть
    if (sessionInterval) clearInterval(sessionInterval);

    sessionInterval = setInterval(() => {
        const now = new Date();
        const diff = now - startTime;

        const hours = Math.floor(diff / (1000 * 60 * 60));
        const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
        const seconds = Math.floor((diff % (1000 * 60)) / 1000);

        document.getElementById('session-duration').textContent =
            `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
    }, 1000);
}

// GPS Tracking
function startGPSTracking() {
    if (!navigator.geolocation) {
        showNotification('GPS не поддерживается вашим устройством', 'error');
        return;
    }

    gpsWatchId = navigator.geolocation.watchPosition(
        sendGPSUpdate,
        (error) => {
            console.error('GPS error:', error);
        },
        {
            enableHighAccuracy: true,
            timeout: 5000,
            maximumAge: 0
        }
    );
}

async function sendGPSUpdate(position) {
    const { latitude, longitude, accuracy, speed } = position.coords;

    // Update map
    if (map && userMarker) {
        // Яндекс.Карты используют [Широта, Долгота]
        userMarker.geometry.setCoordinates([latitude, longitude]);
        map.setCenter([latitude, longitude]);
    }

    // Update UI
    document.getElementById('gps-accuracy').textContent = `${Math.round(accuracy)} м`;
    document.getElementById('last-update').textContent = new Date().toLocaleTimeString('ru-RU');

    // КРИТИЧНО: Не отправляем на сервер, если нет активной сессии патруля
    if (!patrolSession) return;

    try {
        await apiRequest('/gps/track', {
            method: 'POST',
            body: JSON.stringify({
                latitude,
                longitude,
                accuracy,
                speed
            })
        });

        // ПРОВЕРКА ГЕОЗОНЫ
        checkGeofence(latitude, longitude);
    } catch (error) {
        console.error('Failed to send GPS update:', error);
    }
}

// Map Initialization
// Яндекс Карты грузятся асинхронно (если их сервер не отвечает, страница больше не зависает):
// ждём их до 20 секунд, иначе показываем сообщение, а всё остальное приложение работает.
function initializeMap(attempt = 0) {
    if (typeof ymaps === 'undefined' || !ymaps.ready) {
        if (attempt < 40) {
            setTimeout(() => initializeMap(attempt + 1), 500);
        } else {
            console.warn('Яндекс Карты недоступны — карта не показана');
            const el = document.getElementById('map');
            if (el && !el.dataset.unavailable) {
                el.dataset.unavailable = '1';
                el.innerHTML = '<div style="height:100%;min-height:160px;display:flex;align-items:center;justify-content:center;text-align:center;padding:1rem;color:var(--text-muted);font-size:.9rem;">Карта временно недоступна. Отметки и GPS работают.</div>';
            }
        }
        return;
    }
    ymaps.ready(() => {
        map = new ymaps.Map('map', {
            center: [55.751244, 37.618423],
            zoom: 15,
            controls: ['zoomControl']
        });

        // Add user marker
        userMarker = new ymaps.Placemark([55.751244, 37.618423], {
            iconCaption: 'Вы здесь'
        }, {
            preset: 'islands#blueCircleDotIcon'
        });

        map.geoObjects.add(userMarker);

        // Точки могли загрузиться раньше карты — дорисуем их
        if (typeof loadCheckpoints === 'function') loadCheckpoints();

        // Try to get user's current location
        if (navigator.geolocation) {
            navigator.geolocation.getCurrentPosition((position) => {
                const coords = [position.coords.latitude, position.coords.longitude];
                userMarker.geometry.setCoordinates(coords);
                map.setCenter(coords);
            });
        }
    });
}

async function loadCheckpoints() {
    try {
        const data = await apiRequest('/checkpoints');

        if (map) {
            // Clear existing markers
            checkpointMarkers.forEach(marker => map.geoObjects.remove(marker));
            checkpointMarkers = [];

            // Add checkpoint markers
            data.checkpoints.forEach(cp => {
                const marker = new ymaps.Placemark([cp.latitude, cp.longitude], {
                    balloonContent: `
            <strong>${cp.name}</strong><br>
            <small>${cp.description || ''}</small><br>
            <small>Тип: ${cp.checkpoint_type === 'kpp' ? 'КПП' : 'Патруль'}</small>
          `
                }, {
                    preset: cp.checkpoint_type === 'kpp' ? 'islands#redDotIcon' : 'islands#greenDotIcon'
                });

                map.geoObjects.add(marker);
                checkpointMarkers.push(marker);

                // Add radius circle
                const circle = new ymaps.Circle([[cp.latitude, cp.longitude], cp.radius_meters], {}, {
                    fillColor: cp.checkpoint_type === 'kpp' ? '#ff000020' : '#00ff0020',
                    strokeColor: cp.checkpoint_type === 'kpp' ? '#ff0000' : '#00ff00',
                    strokeOpacity: 0.5,
                    strokeWidth: 2
                });

                map.geoObjects.add(circle);
                checkpointMarkers.push(circle);
            });
        }
    } catch (error) {
        console.error('Failed to load checkpoints:', error);
    }
}

// QR Scanner
let html5QrCode = null;
let cameraScanLocked = false;
let lastScanCode = null;
let lastScanAt = 0;
let offlineSyncRunning = false;

// Сервер недоступен (нет ответа или ошибка 5xx) — скан сохраняем в очередь, а не теряем
function isServerUnavailable(error) {
    return !error.status || error.status >= 500;
}

async function openQRScanner() {
    document.getElementById('qr-scanner-modal').classList.add('active');

    if (!html5QrCode) {
        html5QrCode = new Html5Qrcode("qr-reader");
    }

    const config = { fps: 10, qrbox: { width: 250, height: 250 } };

    try {
        await html5QrCode.start(
            { facingMode: "environment" },
            config,
            (decodedText) => {
                // Камера читает код ~10 раз в секунду: берём только первое срабатывание
                if (cameraScanLocked) return;
                cameraScanLocked = true;
                html5QrCode.stop().catch(() => { });
                document.getElementById('qr-scanner-modal').classList.remove('active');
                processQRScan(decodedText);
                setTimeout(() => { cameraScanLocked = false; }, 3000);
            },
            (errorMessage) => {
                // scan error, ignore
            }
        );
    } catch (err) {
        console.error("Unable to start scanning", err);
        showNotification("Не удалось запустить камеру", "error");
    }
}

async function closeQRScanner() {
    if (html5QrCode && html5QrCode.isScanning) {
        await html5QrCode.stop();
    }
    document.getElementById('qr-scanner-modal').classList.remove('active');
    document.getElementById('manual-qr-input').value = '';
    document.getElementById('scan-result').innerHTML = '';
    document.getElementById('scan-result').className = 'scan-result';
}

async function submitManualQR() {
    const qrCode = document.getElementById('manual-qr-input').value.trim();

    if (!qrCode) {
        showNotification('Введите 4-значный код', 'error');
        return;
    }

    if (!/^\d{4}$/.test(qrCode) && qrCode.length < 5) {
        showNotification('Код должен состоять из 4 цифр', 'error');
        return;
    }

    await processQRScan(qrCode);
}

async function processQRScan(qrCode) {
    // Тот же код в течение 15 секунд — это повтор, а не новый обход
    const nowMs = Date.now();
    if (qrCode === lastScanCode && nowMs - lastScanAt < 15000) {
        console.log('⏭ Повтор того же кода, пропускаю:', qrCode);
        return;
    }
    lastScanCode = qrCode;
    lastScanAt = nowMs;
    console.log('🔍 Начинаю обработку QR:', qrCode);
    if (!navigator.geolocation) {
        showNotification('GPS не поддерживается', 'error');
        return;
    }

    // Показываем индикатор загрузки
    const resultEl = document.getElementById('scan-result');
    resultEl.innerHTML = '<div style="text-align: center;">⌛ Обработка...</div>';
    resultEl.className = 'scan-result';

    navigator.geolocation.getCurrentPosition(async (position) => {
        const { latitude, longitude, accuracy } = position.coords;
        console.log(`📍 Мои координаты: ${latitude}, ${longitude} (Точность: ${accuracy}м)`);

        const scanData = {
            qr_code_data: qrCode,
            latitude,
            longitude,
            scan_time: new Date().toISOString()
        };

        if (!navigator.onLine) {
            // OFFLINE MODE
            saveScanForLater(scanData, resultEl);
            return;
        }


        try {
            const data = await apiRequest('/scans/scan', {
                method: 'POST',
                body: JSON.stringify(scanData)
            });

            console.log('✅ Ответ сервера:', data);

            // Обновляем счетчик если идет патруль (повтор той же точки не считаем)
            if (patrolSession && !data.duplicate) {
                scanCount++;
                document.getElementById('session-scans').textContent = scanCount;
            }

            // Показываем успех
            resultEl.innerHTML = `
                <div style="text-align: center;">
                    <div class="result-icon" style="color: var(--success-color);"><svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/></svg></div>
                    <div style="font-weight: 700; color: var(--success-color); margin-bottom: 0.25rem;">${data.duplicate ? 'ТОЧКА УЖЕ ОТМЕЧЕНА' : 'ОТМЕТКА ПРИНЯТА'}</div>
                    <div style="font-size: 1rem; font-weight: 600;">${data.checkpoint.name}</div>
                </div>
            `;
            showNotification(data.duplicate ? 'Эта точка уже отмечена' : 'Отметка успешно сохранена', 'success');

            if (document.getElementById('qr-scanner-modal').classList.contains('active')) {
                setTimeout(closeQRScanner, 1500);
            }

            setTimeout(() => {
                loadScanHistory();
                resultEl.innerHTML = '';
            }, 5000);

        } catch (error) {
            console.error('❌ Ошибка сканирования:', error);
            if (isServerUnavailable(error)) {
                // Сеть есть, но сервер не ответил — не теряем скан
                saveScanForLater(scanData, resultEl);
                return;
            }
            // Код ошибки 4xx (далеко от точки, неверный код) — повторять нет смысла,
            // разрешаем сразу отсканировать снова
            lastScanCode = null;
            handleScanError(error, resultEl);
        }
    }, (error) => {
        console.error('❌ Ошибка GPS:', error);
        lastScanCode = null; // GPS не сработал — даём повторить тот же код сразу
        showNotification('Не удалось получить GPS: ' + error.message, 'error');
        resultEl.innerHTML = '<div style="text-align: center;">❌ Ошибка GPS</div>';
    }, {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 0
    });
}

function saveScanForLater(scanData, resultEl) {
    queueOfflineScan(scanData);
    resultEl.innerHTML = `
        <div style="text-align: center;">
            <div class="result-icon" style="color: var(--warning-color);"><svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/></svg></div>
            <div style="font-weight: 700; color: var(--warning-color); margin-bottom: 0.25rem;">СОХРАНЕНО НА ТЕЛЕФОНЕ</div>
            <div style="font-size: 0.8rem;">Отметка уйдёт на сервер автоматически, как только он станет доступен</div>
        </div>
    `;
    if (document.getElementById('qr-scanner-modal').classList.contains('active')) {
        setTimeout(closeQRScanner, 1500);
    }
}

function queueOfflineScan(scan) {
    const queue = JSON.parse(localStorage.getItem('offline_scans') || '[]');
    queue.push(scan);
    localStorage.setItem('offline_scans', JSON.stringify(queue));
    showNotification('Данные сохранены локально (оффлайн)', 'info');
}

async function syncOfflineData() {
    // Одна синхронизация за раз: иначе одна и та же очередь уходит дважды (дубли)
    if (offlineSyncRunning || !authToken) return;
    const queue = JSON.parse(localStorage.getItem('offline_scans') || '[]');
    if (queue.length === 0) return;
    offlineSyncRunning = true;

    try {
        console.log(`🔄 Синхронизация данных: ${queue.length} сканов...`);
        showNotification(`Синхронизация ${queue.length} сохраненных сканов...`, 'info');

        const remaining = [];
        let dropped = 0;
        for (const scan of queue) {
            try {
                await apiRequest('/scans/scan', {
                    method: 'POST',
                    body: JSON.stringify(scan)
                });
            } catch (error) {
                if (isServerUnavailable(error)) {
                    console.error('Сервер недоступен, скан остаётся в очереди:', error);
                    remaining.push(scan);
                } else {
                    // Сервер отклонил скан (далеко, неверный код) — повтор не поможет
                    console.error('Скан отклонён сервером, убираю из очереди:', error);
                    dropped++;
                }
            }
        }

        // За время отправки могли добавиться новые сканы — не теряем их
        const current = JSON.parse(localStorage.getItem('offline_scans') || '[]');
        const added = current.slice(queue.length);
        localStorage.setItem('offline_scans', JSON.stringify(remaining.concat(added)));

        if (remaining.length === 0) {
            showNotification(dropped ? `Синхронизировано, отклонено сервером: ${dropped}` : 'Все сохранённые сканы отправлены', dropped ? 'info' : 'success');
            loadScanHistory();
        }
    } finally {
        offlineSyncRunning = false;
    }
}

// Повторная отправка очереди раз в минуту — на случай, если сервер был недоступен при включённой сети
setInterval(() => { if (navigator.onLine) syncOfflineData(); }, 60000);

function handleScanError(error, resultEl) {
    resultEl.innerHTML = `
        <div style="text-align: center;">
            <div class="result-icon" style="color: var(--danger-color);"><svg xmlns="http://www.w3.org/2000/svg" width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6M9 9l6 6"/></svg></div>
            <div style="font-weight: 700; color: var(--danger-color); margin-bottom: 0.25rem;">НЕ СОХРАНЕНО</div>
            <div style="font-size: 0.875rem;">${error.message}</div>
        </div>
    `;
    resultEl.className = 'scan-result error';
    showNotification(error.message, 'error');
}

// Scan History
async function loadScanHistory() {
    try {
        const data = await apiRequest(`/scans?limit=${scanHistoryLimit}`);
        const historyEl = document.getElementById('scan-history');

        if (data.scans.length === 0) {
            historyEl.innerHTML = `
                <div style="text-align: center; padding: 2rem; color: var(--text-muted);">
                    <div style="margin-bottom: 0.75rem; display: flex; justify-content: center;"><svg xmlns="http://www.w3.org/2000/svg" width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></div>
                    <div>Нет сканирований</div>
                </div>
            `;
            return;
        }

        historyEl.innerHTML = data.scans.map(scan => `
            <div class="scan-item">
                <div class="scan-icon ${scan.is_valid ? 'success' : 'error'}">
                    ${scan.is_valid ? '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 5 5 9-10"/></svg>' : '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>'}
                </div>
                <div class="scan-details">
                    <div class="scan-checkpoint">${scan.checkpoint_name}</div>
                    <div class="scan-time">${formatDateTime(scan.scan_time)}</div>
                    ${scan.distance_meters ? `<div class="scan-distance">Расстояние: ${Math.round(scan.distance_meters)} м</div>` : ''}
                </div>
            </div>
        `).join('');

        // Show/Hide "Load More" button
        const moreContainer = document.getElementById('scanHistoryMoreContainer');
        if (moreContainer) {
            if (data.scans.length >= scanHistoryLimit) {
                moreContainer.style.display = 'block';
            } else {
                moreContainer.style.display = 'none';
            }
        }
    } catch (error) {
        console.error('Failed to load scan history:', error);
    }
}

async function loadMoreHistory() {
    const btn = document.getElementById('loadMoreHistory');
    if (btn) {
        btn.disabled = true;
        btn.textContent = 'Загрузка...';
    }

    scanHistoryLimit += 5;
    await loadScanHistory();

    if (btn) {
        btn.disabled = false;
        btn.textContent = 'Показать еще';
    }
}

// Realtime Updates
function startRealtimeUpdates() {
    // Reload scan history every 30 seconds
    setInterval(loadScanHistory, 30000);
}

// Notifications
function showNotification(message, type = 'info') {
    // Simple notification using a temporary div
    const notification = document.createElement('div');
    notification.style.cssText = `
        position: fixed;
        top: 20px;
        right: 20px;
        padding: 1rem 1.5rem;
        background: ${type === 'success' ? 'var(--success-color)' : 'var(--danger-color)'};
        color: white;
        border - radius: 0.5rem;
        box - shadow: var(--shadow - lg);
        z - index: 10000;
        animation: slideIn 0.3s ease - out;
        `;
    notification.textContent = message;

    document.body.appendChild(notification);

    setTimeout(() => {
        notification.style.animation = 'slideOut 0.3s ease-out';
        setTimeout(() => notification.remove(), 300);
    }, 3000);
}

// Utilities
function formatDateTime(dateString) {
    const date = new Date(dateString);
    return date.toLocaleString('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
    });
}

// Add animations to CSS
const style = document.createElement('style');
style.textContent = `
        @keyframes slideIn {
    from {
                transform: translateX(400px);
                opacity: 0;
            }
    to {
                transform: translateX(0);
                opacity: 1;
            }
        }

        @keyframes slideOut {
    from {
                transform: translateX(0);
                opacity: 1;
            }
    to {
                transform: translateX(400px);
                opacity: 0;
            }
        }
        `;
document.head.appendChild(style);

// УПРАВЛЕНИЕ ТЕРРИТОРИЕЙ (Geofencing)
async function loadTerritory() {
    try {
        const data = await apiRequest('/gps/territory');
        territoryPolygon = data.polygon || [];
        console.log('📐 Территория загружена:', territoryPolygon.length, 'точек');
    } catch (error) {
        console.error('Failed to load territory:', error);
    }
}

function checkGeofence(latitude, longitude) {
    if (!territoryPolygon || territoryPolygon.length < 3) return; // Территория не задана

    const isInside = isPointInPolygon([latitude, longitude], territoryPolygon);
    const alertEl = document.getElementById('geofence-alert');

    if (!isInside) {
        if (alertEl.style.display === 'none') {
            console.warn('🚨 СОТРУДНИК ВНЕ ЗОНЫ!');
            alertEl.style.display = 'flex';
        }
    } else {
        alertEl.style.display = 'none';
    }
}

function isPointInPolygon(point, polygon) {
    const x = point[0], y = point[1];
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const xi = polygon[i][0], yi = polygon[i][1];
        const xj = polygon[j][0], yj = polygon[j][1];
        const intersect = ((yi > y) !== (yj > y))
            && (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
}

