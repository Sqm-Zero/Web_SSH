// ===== State =====
let stompClient = null;
let connected = false;
let isFullscreen = false;
let currentFileManagerServer = null; // 当前文件管理器连接的服务器
let currentPath = "/";               // 当前浏览路径
let selectedFile = null;             // 当前选中的文件/目录信息
let reconnectTimer = null;           // 自动重连倒计时计时器
let reconnectRemain = 0;             // 剩余秒数
let latencyTimer = null;             // 延迟定时器

const tabs = []; // {id, name, term, fitAddon, searchAddon}
let activeTab = null;
let selectedFiles = new Set(); // 用于存储多选的文件名
let lastSelectedFile = null; // 用于 Shift 选择

// ===== UI helpers =====
function switchPage(page, el) {
    document.querySelectorAll('.nav .item').forEach(n => n.classList.remove('active'));
    if (el) el.classList.add('active');
    ['ssh','dashboard','files','settings','scheduler'].forEach(p => {
        const sec = document.getElementById('page-'+p);
        if (!sec) return;
        if (p === page) {
            sec.classList.remove('hidden');
            if (p === 'dashboard') {
                if (document.readyState === 'loading') {
                    document.addEventListener('DOMContentLoaded', populateDashboardServerSelect);
                } else {
                    populateDashboardServerSelect();
                }
            }
            if (p === 'scheduler') loadSchedulerPage();
        } else {
            sec.classList.add('hidden');
        }
    });
    // 移除或注释掉旧的 if (page === 'files') {...} 逻辑
}

const TERMINAL_THEMES = {
    dark: {
        background: '#0b0f1e',
        foreground: '#e5e7eb',
        cursor: '#e5e7eb',
        cursorAccent: '#0b0f1e',
        selection: 'rgba(59, 130, 246, 0.3)', // #3b82f6 with alpha
        black: '#000000',
        red: '#ef4444',
        green: '#22c55e',
        yellow: '#f59e0b',
        blue: '#3b82f6',
        magenta: '#8b5cf6',
        cyan: '#06b6d4',
        white: '#e5e7eb',
        brightBlack: '#64748b',
        brightRed: '#f87171',
        brightGreen: '#4ade80',
        brightYellow: '#fbbf24',
        brightBlue: '#60a5fa',
        brightMagenta: '#a78bfa',
        brightCyan: '#22d3ee',
        brightWhite: '#f8fafc'
    },
    light: {
        background: '#f1f5f9',
        foreground: '#1e293b',
        cursor: '#1e293b',
        cursorAccent: '#f1f5f9',
        selection: 'rgba(147, 197, 253, 0.3)', // #93c5fd with alpha
        black: '#000000',
        red: '#ef4444',
        green: '#10b981',
        yellow: '#f59e0b',
        blue: '#3b82f6',
        magenta: '#8b5cf6',
        cyan: '#0891b2',
        white: '#1e293b',
        brightBlack: '#94a3b8',
        brightRed: '#f87171',
        brightGreen: '#34d399',
        brightYellow: '#fbbf24',
        brightBlue: '#60a5fa',
        brightMagenta: '#a78bfa',
        brightCyan: '#06b6d4',
        brightWhite: '#0f172a'
    }
};

function toggleTheme(){
    document.body.classList.toggle('theme-light');
    const themeIcon = document.querySelector('.side-actions .btn.ghost i');
    if (document.body.classList.contains('theme-light')) {
        themeIcon.className = 'fa fa-sun';
    } else {
        themeIcon.className = 'fa fa-moon';
    }
    const isLight = document.body.classList.contains('theme-light');
    localStorage.setItem('webssh-theme', isLight ? 'light' : 'dark');

    // --- 使用新的主题配置 ---
    const newTheme = isLight ? TERMINAL_THEMES.light : TERMINAL_THEMES.dark;
    tabs.forEach(tab => {
        if (tab.term) {
            // 使用 options.theme 而不是 setOption
            tab.term.options.theme = newTheme;
        }
    });
    applyBackgroundSettings();
}

function applyBackgroundSettings() {
    const bgType = localStorage.getItem('webssh-bg-type') || 'default';
    const bgImage = localStorage.getItem('webssh-bg-image'); // 存储的是 Data URL

    const body = document.body;
    const sidebar = document.querySelector('.sidebar');

    // 移除所有自定义背景类
    body.classList.remove('custom-bg-full');
    sidebar.classList.remove('custom-bg-sidebar');
    body.style.backgroundImage = '';
    sidebar.style.backgroundImage = '';

    if (bgType !== 'default' && bgImage) {
        if (bgType === 'full') {
            body.classList.add('custom-bg-full');
            body.style.backgroundImage = `url(${bgImage})`;
        } else if (bgType === 'sidebar') {
            sidebar.classList.add('custom-bg-sidebar');
            sidebar.style.backgroundImage = `url(${bgImage})`;
        }
    }
}

// --- 新增：清除背景图片 ---
function clearBackgroundImage() {
    localStorage.removeItem('webssh-bg-image');
    localStorage.setItem('webssh-bg-type', 'default');
    document.getElementById('backgroundType').value = 'default';
    document.getElementById('backgroundImageRow').style.display = 'none';
    applyBackgroundSettings();
    alertOk('背景图片已清除');
}

// --- 新增：应用所有设置 ---
function applySettings() {
    // 应用背景设置
    const bgType = document.getElementById('backgroundType').value;
    localStorage.setItem('webssh-bg-type', bgType);

    const fileInput = document.getElementById('backgroundImage');
    const file = fileInput.files[0];
    if (file) {
        const reader = new FileReader();
        reader.onload = function(e) {
            const dataUrl = e.target.result;
            localStorage.setItem('webssh-bg-image', dataUrl);
            applyBackgroundSettings();
            alertOk('设置已应用');
        };
        reader.readAsDataURL(file);
    } else {
        // 如果没有选择新文件，仅应用类型设置
        applyBackgroundSettings();
        alertOk('设置已应用');
    }
}

function setConnState(text, spinning=false) {
    document.getElementById('stateText').textContent = text;
    document.getElementById('stateSpin').style.display = spinning ? 'inline-block' : 'none';
    const pill = document.getElementById('connState');
    pill.classList.remove('error','success','info');
    pill.classList.add(spinning ? 'info' : (connected? 'success' : 'error'));
}

// ===== 延迟探测 =====
function fetchWithTimeout(url, options = {}, timeoutMs) {
    const s = getAppSettings();
    const ms = typeof timeoutMs === 'number' ? timeoutMs : (s.latencyTimeoutMs || 3000);
    const controller = new AbortController();
    const id = setTimeout(() => controller.abort(), ms);
    return fetch(url, { ...options, signal: controller.signal })
        .finally(() => clearTimeout(id));
}

async function pingLatency() {
    const el = document.getElementById('latencyText');
    if (!el) return;

    const candidates = [
        { url: '/api/ping', method: 'GET' },
        { url: '/actuator/health', method: 'HEAD' },
        { url: '/', method: 'HEAD' }
    ];

    let measured = null;
    for (const c of candidates) {
        try {
            const start = performance.now();
            const res = await fetchWithTimeout(c.url, { method: c.method, cache: 'no-store' }, 3000);
            const end = performance.now();
            if (res.ok) {
                measured = Math.max(1, Math.round(end - start));
                break;
            }
        } catch (e) {
            // 忽略，尝试下一个候选
        }
    }

    if (measured != null) {
        el.textContent = `延迟 ${measured} ms`;
    } else {
        el.textContent = '延迟 -- ms';
    }
}

function startLatencyProbe() {
    const s = getAppSettings();
    clearInterval(latencyTimer);
    // 初始立即测一次
    pingLatency();
    const intervalMs = Math.max(3000, (s.latencyIntervalSec || 10) * 1000);
    latencyTimer = setInterval(pingLatency, intervalMs);
}
function stopLatencyProbe() {
    clearInterval(latencyTimer);
    const el = document.getElementById('latencyText');
    if (el) el.textContent = '延迟 -- ms';
}

// ===== 自动重连倒计时 =====
function startReconnectCountdown(seconds = 5) {
    reconnectRemain = seconds;
    const wrap = document.getElementById('reconnectWrap');
    const text = document.getElementById('reconnectText');
    if (wrap) wrap.classList.remove('hidden');
    clearInterval(reconnectTimer);
    text && (text.textContent = `重连 ${reconnectRemain}s`);
    reconnectTimer = setInterval(() => {
        reconnectRemain -= 1;
        if (text) text.textContent = `重连 ${Math.max(0, reconnectRemain)}s`;
        if (reconnectRemain <= 0) {
            clearInterval(reconnectTimer);
            wrap && wrap.classList.add('hidden');
            // 触发重连：尝试重新建立 STOMP
            ensureStompConnected(() => {
                alertInfo('已尝试自动重连');
            });
        }
    }, 1000);
}
function cancelReconnectCountdown() {
    clearInterval(reconnectTimer);
    const wrap = document.getElementById('reconnectWrap');
    wrap && wrap.classList.add('hidden');
}

// ===== Saved servers (localStorage) =====
const KEY = 'webssh.savedServers.v1';
function refreshSaved(){ loadSavedServers(); alertInfo('已刷新已保存服务器列表'); }
function loadSavedServers(){
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    const sel = document.getElementById('savedServers');
    sel.innerHTML = '<option value="">选择已保存的服务器...</option>';
    list.forEach((s, idx) => {
        const o = document.createElement('option');
        o.value = idx; o.textContent = `${s.name || s.host}:${s.port} (${s.username})`;
        sel.appendChild(o);
    });
}
function loadServerConfig() {
    const sel = document.getElementById('savedServers');
    const idx = sel.selectedIndex;
    if (idx <= 0) return;

    // 先尝试读取远程服务器（fetchServers 填充时写入了 data-server）
    const opt = sel.options[idx];
    let server = null;
    if (opt && opt.dataset && opt.dataset.server) {
        try {
            server = JSON.parse(opt.dataset.server);
        } catch (e) {
            console.warn('解析远程服务器数据失败，回退到本地：', e);
        }
    }

    // 如果没有 data-server，则按本地存储回退
    if (!server) {
        const list = JSON.parse(localStorage.getItem(KEY) || '[]');
        server = list[idx - 1]; // 第一个选项是提示，所以减1
    }

    if (!server) {
        alertWarn('未找到该服务器配置');
        return;
    }

    document.getElementById('host').value = server.host || '';
    document.getElementById('port').value = server.port || 22;
    document.getElementById('username').value = server.username || '';
    document.getElementById('serverName').value = server.name || '';
    document.getElementById('serverTags').value = server.tags || '';
    
    // 加载认证类型
    const authType = server.authType || 'password';
    document.getElementById('authType').value = authType;
    toggleAuthType();
    
    // 根据认证类型加载相应的字段
    if (authType === 'key') {
        document.getElementById('privateKey').value = server.privateKey || '';
        document.getElementById('passphrase').value = server.passphrase || '';
    } else {
        document.getElementById('password').value = server.password || '';
    }
    
    // 保存serverId用于命令历史
    if (server.id) {
        window.currentServerId = server.id;
    }
    
    alertOk('已加载服务器配置');
}

// 切换认证类型显示
function toggleAuthType() {
    const authType = document.getElementById('authType').value;
    const passwordRow = document.getElementById('passwordRow');
    const privateKeyRow = document.getElementById('privateKeyRow');
    const passphraseRow = document.getElementById('passphraseRow');
    
    if (authType === 'key') {
        passwordRow.classList.add('hidden');
        privateKeyRow.classList.remove('hidden');
        passphraseRow.classList.remove('hidden');
    } else {
        passwordRow.classList.remove('hidden');
        privateKeyRow.classList.add('hidden');
        passphraseRow.classList.add('hidden');
    }
}

// --- 新增：日志面板控制 ---
function toggleLogPanel() {
    const logPanel = document.getElementById('logPanel');
    if (logPanel) { // 安全检查
        logPanel.classList.toggle('hidden');
        if (!logPanel.classList.contains('hidden')) {
            const logMessages = document.getElementById('logMessages');
            if (logMessages) {
                logMessages.scrollTop = logMessages.scrollHeight;
            }
        }
    }
}

// --- 新增：添加日志到面板 ---
function addLogToPanel(type, msg) {
    const logPanel = document.getElementById('logPanel');
    const logMessages = document.getElementById('logMessages');
    // 只有当日志面板存在时才添加日志
    if (logPanel && logMessages) {
        const now = new Date();
        const timestamp = `[${now.toLocaleTimeString()}]`;

        const logEntry = document.createElement('div');
        logEntry.className = `log-message log-${type}`;
        logEntry.innerHTML = `<span class="log-timestamp">${timestamp}</span> ${msg}`;

        logMessages.appendChild(logEntry);

        const maxLogs = 100;
        while (logMessages.children.length > maxLogs) {
            logMessages.removeChild(logMessages.firstChild);
        }

        logMessages.scrollTop = logMessages.scrollHeight;
    }
    // 如果没有日志面板，则静默忽略
}

// --- 修改：Alert 函数现在也写入日志面板 ---
function alertInfo(msg) {
    console.log("[INFO]", msg);
    addLogToPanel('info', msg);
    showToast('info', '提示', msg);
}
function alertOk(msg) {
    console.log("[OK]", msg);
    addLogToPanel('success', msg);
    showToast('success', '成功', msg);
}
function alertWarn(msg) {
    console.warn("[WARN]", msg);
    addLogToPanel('warn', msg);
    showToast('warn', '注意', msg);
}
function alertErr(msg) {
    console.error("[ERROR]", msg);
    addLogToPanel('error', msg);
    showToast('error', '错误', msg);
}

// ===== Toast 实现 =====
function getAppSettings() {
    const raw = localStorage.getItem('webssh-app-settings');
    let s = {
        toastEnable: true,
        toastDuration: 3500,
        toastMax: 5,
        latencyIntervalSec: 10,
        latencyTimeoutMs: 3000,
        autoreconnectEnable: true,
        autoreconnectDelaySec: 5
    };
    if (raw) {
        try { s = { ...s, ...JSON.parse(raw) }; } catch(e) { console.warn('解析应用设置失败', e); }
    }
    return s;
}

function saveAppSettings(s) {
    localStorage.setItem('webssh-app-settings', JSON.stringify(s));
}

function applyAppSettings() {
    const s = getAppSettings();
    // 从表单读取
    const toastEnable = document.getElementById('toastEnable')?.checked ?? s.toastEnable;
    const toastDuration = parseInt(document.getElementById('toastDuration')?.value ?? s.toastDuration, 10) || 3500;
    const toastMax = parseInt(document.getElementById('toastMax')?.value ?? s.toastMax, 10) || 5;
    const latencyIntervalSec = parseInt(document.getElementById('latencyIntervalSec')?.value ?? s.latencyIntervalSec, 10) || 10;
    const latencyTimeoutMs = parseInt(document.getElementById('latencyTimeoutMs')?.value ?? s.latencyTimeoutMs, 10) || 3000;
    const autoreconnectEnable = document.getElementById('autoreconnectEnable')?.checked ?? s.autoreconnectEnable;
    const autoreconnectDelaySec = parseInt(document.getElementById('autoreconnectDelaySec')?.value ?? s.autoreconnectDelaySec, 10) || 5;

    const merged = { toastEnable, toastDuration, toastMax, latencyIntervalSec, latencyTimeoutMs, autoreconnectEnable, autoreconnectDelaySec };
    saveAppSettings(merged);

    // 应用到运行中的探测/计时器
    clearInterval(latencyTimer);
    startLatencyProbe();
    alertOk('设置已应用');
}

function hydrateAppSettingsToForm() {
    const s = getAppSettings();
    const setVal = (id, value) => { const el = document.getElementById(id); if (el) el.value = value; };
    const setChk = (id, value) => { const el = document.getElementById(id); if (el) el.checked = !!value; };
    setChk('toastEnable', s.toastEnable);
    setVal('toastDuration', s.toastDuration);
    setVal('toastMax', s.toastMax);
    setVal('latencyIntervalSec', s.latencyIntervalSec);
    setVal('latencyTimeoutMs', s.latencyTimeoutMs);
    setChk('autoreconnectEnable', s.autoreconnectEnable);
    setVal('autoreconnectDelaySec', s.autoreconnectDelaySec);
}

function testToast() {
    showToast('success', '测试成功', '这是一条测试提示。');
}

function showToast(type, title, desc, durationOverride) {
    const s = getAppSettings();
    if (!s.toastEnable) return;
    const durationMs = typeof durationOverride === 'number' ? durationOverride : s.toastDuration;
    const container = document.getElementById('toastContainer');
    if (!container) return;

    // 超过上限时移除最早的
    while (container.children.length >= s.toastMax) {
        container.removeChild(container.firstChild);
    }

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerHTML = `
        <div class="icon">${iconForType(type)}</div>
        <div class="content">
            <div class="title">${escapeHtml(title || '')}</div>
            <div class="desc">${escapeHtml(desc || '')}</div>
        </div>
        <div class="close" title="关闭">✕</div>
        <div class="bar"><span></span></div>
    `;

    const bar = toast.querySelector('.bar > span');
    let startTime;
    let rafId;
    function tick(ts) {
        if (!startTime) startTime = ts;
        const p = Math.min(1, (ts - startTime) / durationMs);
        bar.style.transform = `scaleX(${1 - p})`;
        if (p < 1) rafId = requestAnimationFrame(tick); else removeToast();
    }
    function removeToast() {
        cancelAnimationFrame(rafId);
        if (toast.parentNode) container.removeChild(toast);
    }
    toast.querySelector('.close').addEventListener('click', removeToast);

    container.appendChild(toast);
    rafId = requestAnimationFrame(tick);
}

function iconForType(type) {
    switch (type) {
        case 'success': return '<i class="fa fa-check-circle" style="color: var(--acc-2)"></i>';
        case 'warn': return '<i class="fa fa-exclamation-triangle" style="color: var(--warn)"></i>';
        case 'error': return '<i class="fa fa-times-circle" style="color: var(--danger)"></i>';
        default: return '<i class="fa fa-info-circle" style="color: var(--acc)"></i>';
    }
}

function escapeHtml(str) {
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// 规范化端口显示：后端可能返回 ['0.0.0.0:80->80/tcp, :::80->80/tcp']
function normalizePorts(ports) {
    if (!ports) return [];
    let list = [];
    if (Array.isArray(ports)) {
        ports.forEach(item => {
            if (typeof item === 'string') {
                item.split(',').forEach(s => {
                    const t = s.trim();
                    if (t) list.push(t);
                });
            }
        });
    } else if (typeof ports === 'string') {
        ports.split(',').forEach(s => { const t = s.trim(); if (t) list.push(t); });
    }
    return list;
}

// 从 docker ps 的端口字符串中提取 映射的 hostPort 与 containerPort
// 示例: "0.0.0.0:80->80/tcp, :::80->80/tcp" 或 "0.0.0.0:8080->80/tcp, 443/tcp"
function extractPortMappings(ports) {
    const items = normalizePorts(ports);
    const mappings = [];
    const re = /(?:(?:\S+?):)?(\d+)->(\d+)\/(tcp|udp)/i; // 捕获 hostPort->containerPort
    items.forEach(s => {
        const m = s.match(re);
        if (m) {
            mappings.push({ hostPort: m[1], containerPort: m[2], proto: m[3].toLowerCase() });
        }
    });
    return mappings;
}

// ===== STOMP connect / flow =====
function ensureStompConnected(onReady){
    if (stompClient && connected) return onReady && onReady();
    setConnState('正在连接...', true);
    const socket = new SockJS('/ssh-ws');
    stompClient = Stomp.over(socket);
    // 生产建议：stompClient.debug = null;
    stompClient.connect({}, () => {
        connected = true;
        setConnState('已连接');
        cancelReconnectCountdown();
        startLatencyProbe();
        // 连接成功后立即刷新一次延迟显示
        setTimeout(pingLatency, 50);
        // 订阅服务端输出
        stompClient.subscribe('/user/queue/output', (msg) => {
            try {
                const body = JSON.parse(msg.body);
                if (body.type === 'output' && body.data != null) appendOutput(body.data);
                if (body.type === 'connected') alertOk(body.message || 'SSH 连接建立成功');
                if (body.type === 'error') alertErr(body.message || '错误');
            } catch(e) { console.error(e); }
        });
        if (onReady) onReady();
    }, (err) => {
        connected = false;
        setConnState('连接失败');
        alertErr('STOMP 连接失败：' + (err && err.body || err));
        stopLatencyProbe();
        startReconnectCountdown(5);
    });
}

function connectSSH(){
    const host = document.getElementById('host').value.trim();
    const port = parseInt(document.getElementById('port').value, 10) || 22;
    const username = document.getElementById('username').value.trim();
    const authType = document.getElementById('authType').value;
    
    if (!host || !username) { return alertWarn('请填写主机与用户名'); }
    
    const connectPayload = { host, port, username };
    
    // 根据认证类型添加相应的认证信息
    if (authType === 'key') {
        const privateKey = document.getElementById('privateKey').value.trim();
        const passphrase = document.getElementById('passphrase').value;
        if (!privateKey) {
            return alertWarn('请填写SSH私钥');
        }
        connectPayload.privateKey = privateKey;
        if (passphrase) {
            connectPayload.passphrase = passphrase;
        }
    } else {
        const password = document.getElementById('password').value;
        if (!password) {
            return alertWarn('请填写密码');
        }
        connectPayload.password = password;
    }
    
    // 添加serverId用于命令历史记录
    if (window.currentServerId) {
        connectPayload.serverId = window.currentServerId;
    }
    
    ensureStompConnected(() => {
        stompClient.send('/app/ssh/connect', {}, JSON.stringify(connectPayload));
        document.getElementById('disconnectBtn').disabled = false;
        saveToLocal(host, port, username, authType === 'key' ? null : document.getElementById('password').value, authType);
        if (!activeTab) createNewTab();
    });
}

// 保存到本地存储
function saveToLocal(host, port, username, password, authType){
    const name = document.getElementById('serverName').value.trim() || `${host}:${port}`;
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    // 检查是否已存在，避免重复 (可选，提升用户体验)
    const existingIndex = list.findIndex(s => s.host === host && s.port === port && s.username === username);
    const serverObj = { host, port, username, name, authType: authType || 'password' };
    
    if (authType === 'key') {
        serverObj.privateKey = document.getElementById('privateKey').value;
        serverObj.passphrase = document.getElementById('passphrase').value;
    } else {
        serverObj.password = password;
    }
    
    if (existingIndex >= 0) {
        list[existingIndex] = serverObj; // 更新现有条目
        alertInfo('已更新本地保存的服务器配置');
    } else {
        list.push(serverObj); // 新增条目
        alertOk('已保存到本地');
    }
    localStorage.setItem(KEY, JSON.stringify(list));
    loadSavedServers(); // 更新下拉列表
}

// 保存到服务器
async function saveToServer(host, port, username, password, authType, privateKey, passphrase) {
    try {
        const name = document.getElementById('serverName').value.trim();
        const tags = document.getElementById('serverTags').value.trim();
        const serverData = {
            name: name || `${host}:${port}`,
            host,
            port,
            username,
            authType: authType || 'password',
            tags: tags || null
        };
        
        // 根据认证类型添加相应的认证信息
        if (authType === 'key') {
            serverData.privateKey = privateKey;
            if (passphrase) {
                serverData.passphrase = passphrase;
            }
        } else {
            serverData.password = password;
        }

        const response = await fetch('/api/servers', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(serverData)
        });
        const result = await response.json();

        if (result.success) {
            alertOk('已保存到服务器');
            // 保存serverId
            if (result.id) {
                window.currentServerId = result.id;
            }
            // 同时也更新本地列表，保持同步
            saveToLocal(host, port, username, password, authType);
            // 刷新服务器列表
            await fetchServers();
            return true;
        } else {
            alertErr('保存到服务器失败: ' + result.message);
            return false;
        }
    } catch (error) {
        alertErr('保存到服务器失败: ' + error.message);
        return false;
    }
}

// 手动保存到服务器
function manuallySaveToServer() {
    const host = document.getElementById('host').value.trim();
    const port = parseInt(document.getElementById('port').value, 10) || 22;
    const username = document.getElementById('username').value.trim();
    const authType = document.getElementById('authType').value;
    
    if (!host || !username) {
        alertWarn('请先填写主机地址和用户名');
        return;
    }
    
    let password = null;
    let privateKey = null;
    let passphrase = null;
    
    if (authType === 'key') {
        privateKey = document.getElementById('privateKey').value.trim();
        passphrase = document.getElementById('passphrase').value;
        if (!privateKey) {
            alertWarn('请填写SSH私钥');
            return;
        }
    } else {
        password = document.getElementById('password').value;
    }
    
    saveToServer(host, port, username, password, authType, privateKey, passphrase);
}

function disconnectSSH(){
    if (!stompClient) return;
    stompClient.send('/app/ssh/disconnect', {}, JSON.stringify({}));
    document.getElementById('disconnectBtn').disabled = true;
    alertInfo('已发送断开请求');
    // 主动断开后也停止延迟探测
    stopLatencyProbe();
}

async function testConnection() {
    const host = document.getElementById('host').value.trim();
    const port = parseInt(document.getElementById('port').value, 10) || 22;
    const username = document.getElementById('username').value.trim();
    const authType = document.getElementById('authType').value;
    
    if (!host || !username) return alertWarn('请填写主机与用户名');
    
    const testData = { host, port, username, authType: authType || 'password' };
    
    // 根据认证类型添加相应的认证信息
    if (authType === 'key') {
        const privateKey = document.getElementById('privateKey').value.trim();
        const passphrase = document.getElementById('passphrase').value;
        if (!privateKey) {
            return alertWarn('请填写SSH私钥');
        }
        testData.privateKey = privateKey;
        if (passphrase) {
            testData.passphrase = passphrase;
        }
    } else {
        const password = document.getElementById('password').value;
        if (!password) {
            return alertWarn('请填写密码');
        }
        testData.password = password;
    }
    
    try {
        const res = await fetch('/api/servers/test', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(testData)
        });
        const data = await res.json();
        if (data.success) {
            alertOk('连接测试成功');
        } else {
            alertErr('连接测试失败: ' + data.message);
        }
    } catch (err) {
        alertErr('请求失败: ' + err.message);
    }
}

async function fetchServers() {
    try {
        const res = await fetch('/api/servers');
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const servers = await res.json();

        // === 添加这部分：将远程服务器填充到首页下拉列表 ===
        // 注意：这里需要决定是 *替换* 本地列表还是 *合并* 本地列表
        // 当前逻辑：用远程列表替换下拉列表内容
        const sel = document.getElementById('savedServers');
        if (sel) { // 确保元素存在
            sel.innerHTML = '<option value="">选择已保存的服务器...</option>';
            servers.forEach((s, idx) => {
                const opt = document.createElement('option');
                opt.value = `remote_${s.id}`;
                opt.textContent = `${s.name || s.host}:${s.port} (${s.username})`;
                opt.dataset.server = JSON.stringify(s); // 存储完整数据
                sel.appendChild(opt);
            });
        }

        // 渲染动态标签过滤按钮
        const tagBtns = document.getElementById('dynamicTagBtns');
        if (tagBtns) {
            const allTags = new Set();
            servers.forEach(s => {
                if (s.tags) s.tags.split(',').map(t => t.trim()).filter(Boolean).forEach(t => allTags.add(t));
            });
            tagBtns.innerHTML = '';
            allTags.forEach(tag => {
                const btn = document.createElement('button');
                btn.className = 'btn ghost tag-filter-btn';
                btn.dataset.tag = tag;
                btn.style.cssText = 'font-size:12px; padding:2px 10px;';
                btn.textContent = tag;
                btn.onclick = () => filterByTag(btn, tag);
                tagBtns.appendChild(btn);
            });
        }
        // ======================================================

        return servers;
    } catch (err) {
        console.error('加载服务器列表失败:', err);
        alertErr('无法连接服务器列表: ' + err.message);
        // 失败时仍可加载本地缓存
        loadSavedServers(); // 回退到加载本地
        return []; // 返回空数组
    }
}

// ===== Xterm tabs =====
// 标签过滤
function filterByTag(btn, tag) {
    document.querySelectorAll('.tag-filter-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const sel = document.getElementById('savedServers');
    if (!sel) return;
    Array.from(sel.options).forEach(opt => {
        if (!opt.dataset.server) { opt.style.display = ''; return; }
        if (!tag) { opt.style.display = ''; return; }
        try {
            const s = JSON.parse(opt.dataset.server);
            opt.style.display = (s.tags && s.tags.split(',').map(t => t.trim()).includes(tag)) ? '' : 'none';
        } catch { opt.style.display = ''; }
    });
}

function createNewTab(name){
    const tabId = 'tab-' + Date.now();
    const terminalSettings = loadTerminalSettings();
    // 创建终端时不设置 theme
    const term = new Terminal({
        cursorBlink: true,
        fontSize: terminalSettings.fontSize,
    });
    const fitAddon = new FitAddon.FitAddon();
    const searchAddon = new SearchAddon.SearchAddon();
    term.loadAddon(fitAddon);
    term.loadAddon(searchAddon);

    // --- 新增：根据当前全局主题立即设置终端主题 ---
    const isLight = document.body.classList.contains('theme-light');
    term.options.theme = isLight ? TERMINAL_THEMES.light : TERMINAL_THEMES.dark; // 应用初始主题

    // Tabs UI
    const tabEl = document.createElement('div');
    tabEl.className = 'tab active';
    tabEl.dataset.id = tabId;
    tabEl.innerHTML = `<i class="fa fa-terminal"></i><span>${name || 'SSH'}</span> <i class="fa fa-xmark close"></i>`;
    tabEl.addEventListener('click', (e) => {
        if (e.target && e.target.classList.contains('close')) { closeTab(tabId); e.stopPropagation(); return; }
        activateTab(tabId);
    });
    document.getElementById('terminalTabs').appendChild(tabEl);

    const pane = document.createElement('div');
    pane.className = 'term-pane';
    pane.id = tabId;
    document.getElementById('terminalStage').appendChild(pane);

    term.open(pane);
    fitAddon.fit();

    // 输入 → 发送到后端
    // 为命令历史增加一条：按 Enter 时将本行作为命令上报到 /app/ssh/command
    const tabState = { id: tabId, name: name || 'SSH', term, fitAddon, searchAddon, lineBuffer: '' };
    term.onData(data => {
        // 先把用户输入原样发送给后端输入流，保证交互实时
        if (stompClient && connected) {
            stompClient.send('/app/ssh/input', {}, JSON.stringify({ data }));
        }
        // 累积本行输入，按 Enter 上报命令
        try {
            // 处理退格
            if (data === '\u0008' || data === '\u007F') { // BS 或 DEL
                if (tabState.lineBuffer.length > 0) {
                    tabState.lineBuffer = tabState.lineBuffer.slice(0, -1);
                }
                return;
            }
            // 回车：提交命令（忽略空白）
            if (data === '\r' || data === '\n') {
                const cmd = tabState.lineBuffer.trim();
                if (cmd && stompClient && connected) {
                    stompClient.send('/app/ssh/command', {}, JSON.stringify({ command: cmd }));
                }
                tabState.lineBuffer = '';
                return;
            }
            // 可打印字符：累积
            if (typeof data === 'string') {
                // 控制字符过滤，仅保留可见字符和空格
                const printable = data.replace(/[^\x20-\x7E\u4e00-\u9fa5]/g, '');
                if (printable) {
                    tabState.lineBuffer += printable;
                }
            }
        } catch (e) {
            console.warn('命令行缓冲处理失败:', e);
        }
    });

    tabs.push(tabState);
    activateTab(tabId);

    // 不在这里绑定 resize，改为使用全局唯一的节流处理
}

function activateTab(tabId){
    activeTab = tabId;
    document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.id === tabId));
    document.querySelectorAll('.term-pane').forEach(p => p.classList.toggle('active', p.id === tabId));
    const t = tabs.find(x => x.id === tabId);
    if (t) {
        t.fitAddon.fit();
        updateStatus(t.term);
    }
}

function closeTab(tabId){
    const idx = tabs.findIndex(x => x.id === tabId);
    if (idx === -1) return;
    const t = tabs[idx];
    t.term.dispose();
    document.querySelector(`.tab[data-id="${tabId}"]`)?.remove();
    document.getElementById(tabId)?.remove();
    tabs.splice(idx,1);
    if (activeTab === tabId) {
        if (tabs.length) activateTab(tabs[tabs.length-1].id); else activeTab = null;
    }
}

// 全屏终端功能
/* function fitActiveTerminal(){
     const t = getActive();
     if (!t) return;
     // 如果当前是全屏模式，直接适配全屏
     if (isFullscreen) {
         t.fitAddon.fit();
         updateStatus(t.term);
         return;
     }
     // 否则适配当前窗口
     t.fitAddon.fit();
     updateStatus(t.term);
     // 发送窗口大小调整消息到后端
     if (stompClient && connected) {
         stompClient.send('/app/ssh/resize', {}, JSON.stringify({
             cols: t.term.cols,
             rows: t.term.rows
         }));
     }
 }*/
// 适配当前活动终端到容器尺寸（不切换全屏）
function fitActiveTerminal() {
    const t = getActive();
    if (!t) return;
    t.fitAddon.fit();
    updateStatus(t.term);
    if (stompClient && connected) {
        stompClient.send('/app/ssh/resize', {}, JSON.stringify({
            cols: t.term.cols,
            rows: t.term.rows
        }));
    }
}

// 切换终端全屏模式
function toggleTerminalFullscreen() {
    const terminalContainer = document.getElementById('terminal-container');
    const btn = document.getElementById('terminalFullscreenBtn');
    if (!terminalContainer) return;
    if (!isFullscreen) {
        // 进入全屏模式
        terminalContainer.classList.add('fullscreen-terminal');
        if (btn) btn.innerHTML = '<i class="fa fa-compress"></i> 退出全屏';
        isFullscreen = true;
    } else {
        // 退出全屏模式
        terminalContainer.classList.remove('fullscreen-terminal');
        if (btn) btn.innerHTML = '<i class="fa fa-expand"></i> 全屏终端';
        isFullscreen = false;
    }
    // 适配终端大小
    setTimeout(() => {
        const t = getActive();
        if (t) {
            t.fitAddon.fit();
            updateStatus(t.term);
            // 发送窗口大小调整消息到后端
            if (stompClient && connected) {
                stompClient.send('/app/ssh/resize', {}, JSON.stringify({
                    cols: t.term.cols,
                    rows: t.term.rows
                }));
            }
        }
    }, 100);
}

function clearActive(){
    const t = getActive();
    if (!t) return;
    t.term.clear();
}

// ===== 搜索栏与搜索功能 =====
function showSearchBar() {
    const bar = document.getElementById('termSearchBar');
    if (!bar) return;
    bar.classList.remove('hidden');
    const input = document.getElementById('termSearchInput');
    if (input) {
        input.focus();
        input.select();
    }
}

function hideSearchBar() {
    const bar = document.getElementById('termSearchBar');
    if (!bar) return;
    bar.classList.add('hidden');
}

function doSearchNext() {
    const t = getActive();
    if (!t) return;
    const q = document.getElementById('termSearchInput')?.value || '';
    if (!q) return;
    try { t.searchAddon.findNext(q); } catch (e) { console.warn(e); }
}

function doSearchPrev() {
    const t = getActive();
    if (!t) return;
    const q = document.getElementById('termSearchInput')?.value || '';
    if (!q) return;
    try { t.searchAddon.findPrevious(q); } catch (e) { console.warn(e); }
}

function getActive(){
    return tabs.find(x => x.id === activeTab);
}

function appendOutput(text){
    const t = getActive();
    if (!t) return;
    t.term.write(text);
    updateStatus(t.term);
}

function updateStatus(term){
    document.getElementById('statusLeft').textContent = connected ? '在线' : '离线';
    document.getElementById('statusRight').textContent = `行: ${term.rows}, 列: ${term.cols}`;
}

// ===== 命令历史 =====
async function openCommandHistory() {
    if (!window.currentServerId) {
        alertWarn('请先选择或连接服务器后再查看命令历史');
        return;
    }
    const modal = document.getElementById('commandHistoryModal');
    const info = document.getElementById('commandHistoryServerInfo');
    const sel = document.getElementById('savedServers');
    if (sel && sel.selectedIndex > 0) {
        info.textContent = sel.options[sel.selectedIndex].textContent;
    } else {
        info.textContent = `ID ${window.currentServerId}`;
    }
    modal.classList.remove('hidden');
    await refreshCommandHistory();
}

function closeCommandHistory() {
    document.getElementById('commandHistoryModal').classList.add('hidden');
}

async function refreshCommandHistory(limit = 50) {
    const list = document.getElementById('commandHistoryList');
    if (!window.currentServerId) {
        list.innerHTML = '<div class="alert warn">未选择服务器</div>';
        return;
    }
    list.innerHTML = '<div class="alert info"><i class="fa fa-spinner fa-spin"></i> 正在加载...</div>';
    try {
        const res = await fetch(`/api/command-history/server/${window.currentServerId}?limit=${limit}`);
        const data = await res.json();
        if (!data.success) {
            list.innerHTML = `<div class="alert error">加载失败：${data.message || '未知错误'}</div>`;
            return;
        }
        renderCommandHistory(data.data || []);
    } catch (e) {
        list.innerHTML = `<div class="alert error">请求失败：${e.message}</div>`;
    }
}

async function searchCommandHistory() {
    const kw = (document.getElementById('commandHistorySearchInput')?.value || '').trim();
    const list = document.getElementById('commandHistoryList');
    if (!window.currentServerId) {
        alertWarn('未选择服务器');
        return;
    }
    if (!kw) {
        return refreshCommandHistory(50);
    }
    list.innerHTML = '<div class="alert info"><i class="fa fa-spinner fa-spin"></i> 正在搜索...</div>';
    try {
        const res = await fetch(`/api/command-history/server/${window.currentServerId}/search?keyword=${encodeURIComponent(kw)}&limit=50`);
        const data = await res.json();
        if (!data.success) {
            list.innerHTML = `<div class="alert error">搜索失败：${data.message || '未知错误'}</div>`;
            return;
        }
        renderCommandHistory(data.data || []);
    } catch (e) {
        list.innerHTML = `<div class="alert error">请求失败：${e.message}</div>`;
    }
}

async function clearCommandHistory() {
    if (!window.currentServerId) return alertWarn('未选择服务器');
    if (!confirm('确定要清空该服务器的命令历史吗？')) return;
    try {
        const res = await fetch(`/api/command-history/server/${window.currentServerId}`, { method: 'DELETE' });
        const data = await res.json();
        if (data.success) {
            alertOk('已清空命令历史');
            refreshCommandHistory();
        } else {
            alertErr('清空失败：' + (data.message || '未知错误'));
        }
    } catch (e) {
        alertErr('请求失败：' + e.message);
    }
}

function renderCommandHistory(items) {
    const list = document.getElementById('commandHistoryList');
    if (!Array.isArray(items) || items.length === 0) {
        list.innerHTML = '<div class="alert info">暂无命令历史</div>';
        return;
    }
    const frag = document.createDocumentFragment();
    items.forEach(it => {
        const row = document.createElement('div');
        row.style.display = 'grid';
        row.style.gridTemplateColumns = '1fr max-content';
        row.style.gap = '8px';
        row.style.borderBottom = '1px solid var(--border)';
        row.style.padding = '8px 6px';
        const left = document.createElement('div');
        left.style.display = 'flex';
        left.style.flexDirection = 'column';
        const cmd = document.createElement('div');
        cmd.style.fontFamily = "'Courier New', monospace";
        cmd.style.fontSize = '0.9em';
        cmd.textContent = it.command || '';
        const meta = document.createElement('div');
        meta.style.color = 'var(--muted)';
        meta.style.fontSize = '12px';
        const ts = it.executedAt || it.createdAt || it.time || null;
        meta.textContent = ts ? new Date(ts).toLocaleString() : '';
        left.appendChild(cmd);
        left.appendChild(meta);
        const right = document.createElement('div');
        const runBtn = document.createElement('button');
        runBtn.className = 'btn primary';
        runBtn.innerHTML = '<i class="fa fa-play"></i> 运行';
        runBtn.onclick = () => runHistoryCommand(it.command || '');
        right.appendChild(runBtn);
        row.appendChild(left);
        row.appendChild(right);
        frag.appendChild(row);
    });
    list.innerHTML = '';
    list.appendChild(frag);
}

function runHistoryCommand(command) {
    if (!command) return;
    const t = getActive();
    if (!t || !t.term) return alertWarn('没有活动终端');
    // 将命令写入终端并发送到后端
    t.term.write(command + '\r');
    if (stompClient && connected) {
        stompClient.send('/app/ssh/input', {}, JSON.stringify({ data: command + '\n' }));
        stompClient.send('/app/ssh/command', {}, JSON.stringify({ command }));
    }
}

// ===== 文件管理功能 (优化版) =====

// 预定义文件类型图标映射 (提升性能)
const FILE_TYPE_ICONS = {
    // 图片
    'image': ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'svg', 'webp'],
    // 文档
    'document': ['txt', 'log', 'md', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx'],
    // 压缩包
    'archive': ['zip', 'rar', '7z', 'tar', 'gz', 'bz2'],
    // 视频
    'video': ['mp4', 'avi', 'mov', 'mkv', 'wmv', 'flv', 'webm'],
    // 音频
    'audio': ['mp3', 'wav', 'flac', 'aac', 'ogg', 'm4a'],
    // 代码
    'code': ['js', 'ts', 'html', 'css', 'java', 'py', 'cpp', 'c', 'h', 'php', 'rb', 'go', 'rs', 'sh', 'sql']
};

// 获取文件图标类名
function getFileIconClass(filename, isDirectory) {
    if (isDirectory) {
        return 'fa fa-folder';
    }

    const ext = filename.split('.').pop().toLowerCase();
    for (const [type, extensions] of Object.entries(FILE_TYPE_ICONS)) {
        if (extensions.includes(ext)) {
            switch (type) {
                case 'image': return 'fa fa-image';
                case 'document': return 'fa fa-file-alt';
                case 'archive': return 'fa fa-file-archive';
                case 'video': return 'fa fa-file-video';
                case 'audio': return 'fa fa-file-audio';
                case 'code': return 'fa fa-file-code';
                default: break; // 继续循环
            }
        }
    }
    // 默认文件图标
    return 'fa fa-file';
}

// 为特定服务器打开文件管理器
function openFileManagerForServer(server) {
    currentFileManagerServer = server;
    document.getElementById('fileManagerServerName').textContent = server.name || `${server.host}:${server.port}`;
    currentPath = "/";
    updatePathDisplay(currentPath); // 更新路径显示
    document.getElementById('fileManagerModal').classList.remove('hidden');
    listFiles();
}

// 更新路径显示
function updatePathDisplay(path) {
    const displayElement = document.getElementById('currentPathDisplay');
    const inputElement = document.getElementById('currentPathInput');
    displayElement.textContent = path;
    displayElement.title = `点击跳转到: ${path}`;
    inputElement.value = path; // 同步输入框值
}

// 激活路径输入框
function activatePathInput() {
    const displayElement = document.getElementById('currentPathDisplay');
    const inputElement = document.getElementById('currentPathInput');
    displayElement.classList.add('hidden');
    inputElement.classList.remove('hidden');
    inputElement.focus();
    inputElement.select(); // 选中所有文本方便编辑
}

// 停用路径输入框
function deactivatePathInput() {
    const displayElement = document.getElementById('currentPathDisplay');
    const inputElement = document.getElementById('currentPathInput');
    displayElement.classList.remove('hidden');
    inputElement.classList.add('hidden');
}

// 列出文件 (优化版)
async function listFiles(path = currentPath) {
    if (!currentFileManagerServer) {
        alertErr('未选择服务器');
        return;
    }
    const fileList = document.getElementById('fileList');
    fileList.innerHTML = '<div class="alert info">正在加载文件列表...</div>';

    currentPath = path;
    updatePathDisplay(currentPath);

    // 清除之前的多选状态
    selectedFiles.clear();
    lastSelectedFile = null;
    updateMultiSelectToolbar();

    try {
        const response = await fetch(`/api/servers/${currentFileManagerServer.id}/files?path=${encodeURIComponent(path)}`);
        const result = await response.json();
        if (!result.success) {
            fileList.innerHTML = `<div class="alert error">加载失败: ${result.message}</div>`;
            return;
        }
        const files = result.data || [];
        displayFilesOptimized(files);
    } catch (error) {
        fileList.innerHTML = `<div class="alert error">请求失败: ${error.message}</div>`;
    }
}

// 文件列表显示函数，支持多选
function displayFilesOptimized(files) {
    const fileList = document.getElementById('fileList');
    fileList.innerHTML = '';
    if (files.length === 0) {
        fileList.innerHTML = '<div class="alert info">此目录为空</div>';
        updateMultiSelectToolbar(); // 确保工具栏状态正确
        return;
    }

    const fragment = document.createDocumentFragment();
    files.forEach(file => {
        const card = document.createElement('div');
        card.className = `file-card ${file.isDirectory ? 'directory' : 'file'}`;
        card.dataset.name = file.name;
        card.dataset.isDirectory = file.isDirectory;
        // 添加数据属性存储详细信息 (如果后端提供了)
        if (file.size !== undefined) card.dataset.size = file.size;
        if (file.lastModified) card.dataset.lastModified = file.lastModified;
        if (file.permissions) card.dataset.permissions = file.permissions;

        const iconClass = getFileIconClass(file.name, file.isDirectory);
        card.innerHTML = `
            <div class="icon"><i class="${iconClass}"></i></div>
            <div class="name">${file.name}</div>
        `;
        fragment.appendChild(card);
    });
    fileList.appendChild(fragment);

    // 更新选中状态 (如果之前有选中)
    updateFileCardSelectionUI();

    // 使用事件委托处理点击、右键菜单和多选
    fileList.removeEventListener('click', handleFileClick);
    fileList.removeEventListener('contextmenu', handleFileContextMenu);
    fileList.addEventListener('click', handleFileClick);
    fileList.addEventListener('contextmenu', handleFileContextMenu);
}

// 文件点击事件处理函数 (事件委托)
function handleFileClick(e) {
    document.getElementById('fileContextMenu').classList.remove('show');

    let targetCard = e.target.closest('.file-card');
    if (!targetCard) return;

    const filename = targetCard.dataset.name;
    const isCtrlPressed = e.ctrlKey || e.metaKey; // 兼容 Mac
    const isShiftPressed = e.shiftKey;

    if (isShiftPressed && lastSelectedFile) {
        // Shift 选择: 选择从 lastSelectedFile 到当前文件的范围
        performShiftSelect(filename);
    } else if (isCtrlPressed) {
        // Ctrl 选择: 切换单个文件选中状态
        if (selectedFiles.has(filename)) {
            selectedFiles.delete(filename);
        } else {
            selectedFiles.add(filename);
        }
        lastSelectedFile = filename;
    } else {
        // 普通点击: 清除之前选择，只选中当前文件
        selectedFiles.clear();
        selectedFiles.add(filename);
        lastSelectedFile = filename;
    }

    updateFileCardSelectionUI();
    updateMultiSelectToolbar();
}

// 执行 Shift 选择
function performShiftSelect(currentFilename) {
    const allCards = Array.from(document.querySelectorAll('#fileList .file-card'));
    const allNames = allCards.map(card => card.dataset.name);
    const lastIndex = allNames.indexOf(lastSelectedFile);
    const currentIndex = allNames.indexOf(currentFilename);

    if (lastIndex === -1 || currentIndex === -1) return; // 安全检查

    const [start, end] = lastIndex < currentIndex ? [lastIndex, currentIndex] : [currentIndex, lastIndex];

    selectedFiles.clear();
    for (let i = start; i <= end; i++) {
        selectedFiles.add(allNames[i]);
    }
}

// 更新文件卡片的 UI 选中状态
function updateFileCardSelectionUI() {
    document.querySelectorAll('#fileList .file-card').forEach(card => {
        const name = card.dataset.name;
        if (selectedFiles.has(name)) {
            card.classList.add('selected');
        } else {
            card.classList.remove('selected');
        }
    });
}

// 更新多选工具栏
function updateMultiSelectToolbar() {
    const toolbar = document.getElementById('fileMultiSelectToolbar');
    const countSpan = document.getElementById('selectedCount');
    const count = selectedFiles.size;

    if (count > 0) {
        toolbar.classList.remove('hidden');
        countSpan.textContent = `已选择 ${count} 项`;
    } else {
        toolbar.classList.add('hidden');
        countSpan.textContent = '已选择 0 项';
    }
}

// 清除文件选择
function clearFileSelection() {
    selectedFiles.clear();
    lastSelectedFile = null;
    updateFileCardSelectionUI();
    updateMultiSelectToolbar();
    document.getElementById('fileContextMenu').classList.remove('show');
}

// 批量删除
async function bulkDeleteSelectedFiles() {
    if (selectedFiles.size === 0 || !currentFileManagerServer) {
        alertWarn('请先选择文件或目录');
        return;
    }

    const count = selectedFiles.size;
    if (!confirm(`确定要删除选中的 ${count} 项吗?`)) {
        return;
    }

    let successCount = 0;
    let failCount = 0;
    const errors = [];

    // 创建一个包含所有删除 Promise 的数组
    const deletePromises = Array.from(selectedFiles).map(filename => {
        const fullPath = currentPath === '/' ? `/${filename}` : `${currentPath}/${filename}`;
        const isDirectory = document.querySelector(`.file-card[data-name="${CSS.escape(filename)}"]`).dataset.isDirectory === 'true';

        return fetch(`/api/servers/${currentFileManagerServer.id}/file`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ path: fullPath, isDirectory: isDirectory })
        })
            .then(response => response.json())
            .then(result => {
                if (result.success) {
                    successCount++;
                } else {
                    failCount++;
                    errors.push(`${filename}: ${result.message}`);
                }
            })
            .catch(error => {
                failCount++;
                errors.push(`${filename}: ${error.message}`);
            });
    });

    try {
        // 等待所有删除操作完成
        await Promise.all(deletePromises);

        if (failCount === 0) {
            alertOk(`成功删除 ${successCount} 项`);
        } else {
            const errorMsg = `删除完成。成功: ${successCount}, 失败: ${failCount}。\n部分错误:\n${errors.slice(0, 3).join('\n')}${errors.length > 3 ? '\n...' : ''}`;
            alertErr(errorMsg);
        }

        clearFileSelection(); // 清除选择
        listFiles(currentPath); // 刷新列表

    } catch (error) {
        alertErr('批量删除过程中发生未知错误: ' + error.message);
    }
}

// 批量下载 (简单实现：逐个触发下载)
function bulkDownloadSelectedFiles() {
    if (selectedFiles.size === 0 || !currentFileManagerServer) {
        alertWarn('请先选择文件');
        return;
    }

    let fileCount = 0;
    selectedFiles.forEach(filename => {
        // 检查是否为文件 (简单检查)
        const card = document.querySelector(`.file-card[data-name="${CSS.escape(filename)}"]`);
        if (card && card.dataset.isDirectory !== 'true') {
            fileCount++;
            const fullPath = currentPath === '/' ? `/${filename}` : `${currentPath}/${filename}`;
            const url = `/api/servers/${currentFileManagerServer.id}/download?path=${encodeURIComponent(fullPath)}`;
            const link = document.createElement('a');
            link.href = url;
            link.download = filename;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
        }
    });

    if (fileCount === 0) {
        alertWarn('请选择至少一个文件进行下载');
    } else {
        alertOk(`已触发下载 ${fileCount} 个文件。浏览器可能会阻止多个下载弹窗，请允许。`);
    }
}

// 文件右键菜单事件处理函数 (事件委托)
function handleFileContextMenu(e) {
    e.preventDefault();

    let targetCard = e.target.closest('.file-card');
    if (!targetCard) return;

    const filename = targetCard.dataset.name;
    // 如果右键点击的文件未被选中，则清空选择并选中它
    if (!selectedFiles.has(filename)) {
        selectedFiles.clear();
        selectedFiles.add(filename);
        lastSelectedFile = filename;
        updateFileCardSelectionUI();
        updateMultiSelectToolbar();
    }
    // 如果已经选中（包括多选），则保持当前选择

    // 更新 selectedFile 为当前右键点击的文件，以便上下文菜单操作针对它
    selectedFile = {
        name: filename,
        isDirectory: targetCard.dataset.isDirectory === 'true',
        // 可以从 dataset 获取其他信息
        size: targetCard.dataset.size,
        lastModified: targetCard.dataset.lastModified,
        permissions: targetCard.dataset.permissions
    };

    // 高亮当前右键点击的卡片 (可选)
    document.querySelectorAll('.file-card').forEach(c => c.classList.remove('context-menu-target'));
    targetCard.classList.add('context-menu-target'); // 需要添加对应 CSS

    const menu = document.getElementById('fileContextMenu');
    menu.style.top = `${e.clientY}px`;
    menu.style.left = `${e.clientX}px`;
    menu.classList.add('show');
}

// 显示文件信息 (简单版本，使用 alert)
function showFileInfo() {
    // 隐藏上下文菜单
    document.getElementById('fileContextMenu').classList.remove('show');

    if (!selectedFile) {
        alertWarn('请先选择一个文件或目录');
        console.warn("showFileInfo called, but selectedFile is null/undefined.");
        return;
    }

    const modal = document.getElementById('fileInfoModal');
    const titleElement = document.getElementById('fileInfoTitle');
    const nameElement = document.getElementById('infoFileName');
    const typeElement = document.getElementById('infoFileType');
    const sizeElement = document.getElementById('infoFileSize');
    const modifiedElement = document.getElementById('infoFileModified');
    const permissionsElement = document.getElementById('infoFilePermissions');

    // 基本的安全检查
    if (!modal || !titleElement || !nameElement || !typeElement || !sizeElement || !modifiedElement || !permissionsElement) {
        alertErr('文件信息模态框元素未找到');
        console.error("File info modal elements not found in DOM.");
        return;
    }

    // 设置模态框标题
    titleElement.textContent = `文件属性: ${selectedFile.name}`;

    // 填充模态框内容
    nameElement.textContent = selectedFile.name || '-';

    typeElement.textContent = selectedFile.isDirectory ? '目录' : '文件';

    if (selectedFile.size !== undefined && selectedFile.size !== null) {
        sizeElement.textContent = formatFileSize(selectedFile.size);
    } else {
        sizeElement.textContent = '未知';
    }

    // --- 修复时间戳显示 ---
    if (selectedFile.lastModified !== undefined && selectedFile.lastModified !== null) {
        let date;
        // 尝试处理不同格式的时间戳
        if (typeof selectedFile.lastModified === 'number') {
            // 假设是毫秒时间戳
            date = new Date(selectedFile.lastModified);
        } else if (typeof selectedFile.lastModified === 'string') {
            // 尝试解析字符串时间戳
            const num = Number(selectedFile.lastModified);
            if (!isNaN(num)) {
                // 如果字符串能转成数字，假设是毫秒时间戳
                date = new Date(num);
            } else {
                // 否则尝试解析 ISO 字符串或其他格式
                date = new Date(selectedFile.lastModified);
            }
        } else {
            // 其他情况，直接尝试用 Date 构造函数
            date = new Date(selectedFile.lastModified);
        }

        if (date && !isNaN(date.getTime())) {
            modifiedElement.textContent = date.toLocaleString(); // 使用本地化格式
        } else {
            modifiedElement.textContent = `格式无效 (${selectedFile.lastModified})`;
        }
    } else {
        modifiedElement.textContent = '未知';
    }
    // --- /修复时间戳显示 ---

    permissionsElement.textContent = selectedFile.permissions || '未知';

    // 显示模态框
    modal.classList.remove('hidden');
}

// 关闭文件信息模态框
function closeFileInfoModal() {
    const modal = document.getElementById('fileInfoModal');
    if (modal) {
        modal.classList.add('hidden');
    }
}

// 格式化文件大小
function formatFileSize(bytes) {
    if (bytes === 0) return '0 Bytes';
    const k = 1024;
    const sizes = ['Bytes', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
}

// 全局点击事件监听器，用于隐藏上下文菜单和处理路径输入
document.removeEventListener('click', handleGlobalClick); // 移除可能的旧监听器
document.addEventListener('click', handleGlobalClick);

function handleGlobalClick(e) {
    // 隐藏上下文菜单 (如果点击的不是菜单本身或文件卡片)
    if (!e.target.closest('.file-context-menu') && !e.target.closest('.file-card')) {
        document.getElementById('fileContextMenu').classList.remove('show');
        // 可选：取消选中文件
        // selectedFile = null;
        // document.querySelectorAll('.file-card').forEach(c => c.classList.remove('selected'));
    }

    // 处理路径输入框失去焦点 (如果点击的不是路径相关元素)
    const pathDisplay = document.getElementById('currentPathDisplay');
    const pathInput = document.getElementById('currentPathInput');
    if (!pathDisplay.contains(e.target) && !pathInput.contains(e.target)) {
        // 如果输入框是可见的，则尝试跳转并隐藏它
        if (!pathInput.classList.contains('hidden')) {
            const newPath = pathInput.value.trim();
            if (newPath && newPath !== currentPath) {
                listFiles(newPath); // 尝试跳转到新路径
            }
            deactivatePathInput(); // 无论如何都隐藏输入框
        }
    }
}

// 路径输入框按键处理
document.getElementById('currentPathInput').addEventListener('keydown', function(e) {
    if (e.key === 'Enter') {
        const newPath = this.value.trim();
        if (newPath && newPath !== currentPath) {
            listFiles(newPath); // 尝试跳转到新路径
        }
        deactivatePathInput(); // 跳转后隐藏输入框
    } else if (e.key === 'Escape') {
        // ESC 键取消编辑
        deactivatePathInput();
        updatePathDisplay(currentPath); // 恢复显示原始路径
    }
});

// 刷新文件管理器
function refreshFileManager() {
    listFiles(currentPath);
}

// 返回上级目录 (保持不变)
function goToParentDirectory() {
    if (currentPath === '/') return;

    const parts = currentPath.split('/').filter(p => p);
    parts.pop(); // 移除最后一个部分
    const newPath = parts.length > 0 ? '/' + parts.join('/') : '/';

    listFiles(newPath);
}

// ===== 文件操作函数 (保持不变或微调) =====

// 刷新文件页面的服务器列表
async function refreshFilesPage() {
    const container = document.getElementById('filesServerList');
    container.innerHTML = '<div class="alert info">正在加载服务器列表...</div>';

    try {
        const servers = await fetchServers();

        if (servers.length === 0) {
            container.innerHTML = '<div class="alert warn">暂无服务器配置，请先在 SSH 连接页面添加服务器。</div>';
            return;
        }

        container.innerHTML = '';
        const grid = document.createElement('div');
        grid.className = 'grid cols-2';

        servers.forEach(server => {
            const card = document.createElement('div');
            card.className = 'card';
            card.innerHTML = `
                    <div class="card-hd">
                        <div style="display:flex; align-items:center; gap:8px;">
                            <i class="fa fa-server"></i>
                            <b>${server.name || `${server.host}:${server.port}`}</b>
                        </div>
                    </div>
                    <div class="card-bd">
                        <div style="margin-bottom: 15px;">
                            <div><strong>地址:</strong> ${server.host}:${server.port}</div>
                            <div><strong>用户:</strong> ${server.username}</div>
                        </div>
                        <div class="text-right">
                            <button class="btn primary" onclick='openFileManagerForServer(${JSON.stringify(server).replace(/'/g, "\\'")})'>
                                <i class="fa fa-folder-open"></i> 管理文件
                            </button>
                        </div>
                    </div>
                `;
            grid.appendChild(card);
        });

        container.appendChild(grid);
    } catch (error) {
        container.innerHTML = `<div class="alert error">加载服务器列表失败: ${error.message}</div>`;
    }
}

// 关闭文件管理器
function closeFileManager() {
    document.getElementById('fileManagerModal').classList.add('hidden');
    currentFileManagerServer = null;
    selectedFile = null;
    selectedFiles.clear(); // 清除多选
    lastSelectedFile = null;
    updateMultiSelectToolbar(); // 隐藏工具栏
    document.getElementById('fileContextMenu').classList.remove('show');
}

// 下载选中的文件
function downloadSelectedFile() {
    if (!selectedFile || !currentFileManagerServer) {
        alertWarn('请先选择一个文件');
        // 隐藏菜单
        document.getElementById('fileContextMenu').classList.remove('show');
        return;
    }

    if (selectedFile.isDirectory) {
        alertWarn('不能下载目录');
        // 隐藏菜单
        document.getElementById('fileContextMenu').classList.remove('show');
        return;
    }

    const fullPath = currentPath === '/' ? `/${selectedFile.name}` : `${currentPath}/${selectedFile.name}`;
    const url = `/api/servers/${currentFileManagerServer.id}/download?path=${encodeURIComponent(fullPath)}`;

    // 创建一个隐藏的下载链接并点击它
    const link = document.createElement('a');
    link.href = url;
    link.download = selectedFile.name;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);

    // 隐藏菜单
    document.getElementById('fileContextMenu').classList.remove('show');
}

// 删除选中的文件/目录
async function deleteSelectedFile() {
    if (!selectedFile || !currentFileManagerServer) {
        alertWarn('请先选择一个文件或目录');
        // 隐藏菜单
        document.getElementById('fileContextMenu').classList.remove('show');
        return;
    }

    if (!confirm(`确定要删除 "${selectedFile.name}" 吗?`)) {
        // 隐藏菜单
        document.getElementById('fileContextMenu').classList.remove('show');
        return;
    }

    const fullPath = currentPath === '/' ? `/${selectedFile.name}` : `${currentPath}/${selectedFile.name}`;

    try {
        // 注意：这里假设后端 Controller 已经修改为使用 @RequestBody DeleteRequest
        const response = await fetch(`/api/servers/${currentFileManagerServer.id}/file`, {
            method: 'DELETE',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                path: fullPath,
                isDirectory: selectedFile.isDirectory
            })
        });

        const result = await response.json();
        if (result.success) {
            alertOk('删除成功');
            listFiles(currentPath); // 刷新当前目录
        } else {
            alertErr('删除失败: ' + result.message);
        }
    } catch (error) {
        alertErr('请求失败: ' + error.message);
    }

    // 隐藏菜单
    document.getElementById('fileContextMenu').classList.remove('show');
}

// 重命名选中的文件/目录
async function renameSelectedFile() {
    if (!selectedFile || !currentFileManagerServer) {
        alertWarn('请先选择一个文件或目录');
        // 隐藏菜单
        document.getElementById('fileContextMenu').classList.remove('show');
        return;
    }

    const newName = prompt('请输入新的名称:', selectedFile.name);
    if (!newName || newName === selectedFile.name) {
        // 隐藏菜单
        document.getElementById('fileContextMenu').classList.remove('show');
        return;
    }

    const oldPath = currentPath === '/' ? `/${selectedFile.name}` : `${currentPath}/${selectedFile.name}`;
    const newPath = currentPath === '/' ? `/${newName}` : `${currentPath}/${newName}`;

    try {
        // 注意：这里假设后端 Controller 已经修改为使用 @RequestBody RenameRequest
        const response = await fetch(`/api/servers/${currentFileManagerServer.id}/rename`, {
            method: 'PUT',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                oldPath: oldPath,
                newPath: newPath
            })
        });

        const result = await response.json();
        if (result.success) {
            alertOk('重命名成功');
            listFiles(currentPath); // 刷新当前目录
        } else {
            alertErr('重命名失败: ' + result.message);
        }
    } catch (error) {
        alertErr('请求失败: ' + error.message);
    }

    // 隐藏菜单
    document.getElementById('fileContextMenu').classList.remove('show');
}

// 显示上传模态框
function showUploadModal() {
    if (!currentFileManagerServer) {
        alertErr('未选择服务器');
        return;
    }
    document.getElementById('uploadPath').value = currentPath;
    document.getElementById("uploadModal").classList.remove("hidden");
}

// 关闭上传模态框
function closeUploadModal() {
    document.getElementById('uploadModal').classList.add('hidden');
    document.getElementById('uploadFiles').value = '';
}

// 处理文件上传
async function handleUpload() {
    const fileInput = document.getElementById('uploadFiles');
    const uploadPath = document.getElementById('uploadPath').value;
    const files = fileInput.files;

    if (files.length === 0) {
        alertWarn('请选择要上传的文件');
        return;
    }

    if (!currentFileManagerServer) {
        alertErr('未选择服务器');
        return;
    }

    const formData = new FormData();
    for (let i = 0; i < files.length; i++) {
        formData.append('files', files[i]);
    }
    formData.append('path', uploadPath);

    try {
        const response = await fetch(`/api/servers/${currentFileManagerServer.id}/upload`, {
            method: 'POST',
            body: formData
        });

        const data = await response.json();
        if (data.success) {
            alertOk(`成功上传 ${files.length} 个文件`);
            closeUploadModal();
            listFiles(uploadPath); // 刷新文件列表
        } else {
            alertErr('上传失败: ' + data.message);
        }
    } catch (err) {
        alertErr('请求失败: ' + err.message);
    }
}

// --- 在脚本开头或合适位置定义默认设置 ---
const DEFAULT_TERMINAL_SETTINGS = {
    fontFamily: 'monospace',
    fontSize: 14
};

// --- 添加保存和加载设置的函数 ---
function saveTerminalSettings() {
    const settings = {
        fontFamily: document.getElementById('terminalFontFamily').value,
        fontSize: parseInt(document.getElementById('terminalFontSize').value, 10)
    };
    localStorage.setItem('webssh-terminal-settings', JSON.stringify(settings));
}

function loadTerminalSettings() {
    const savedSettings = localStorage.getItem('webssh-terminal-settings');
    let settings;
    if (savedSettings) {
        try {
            settings = JSON.parse(savedSettings);
        } catch (e) {
            console.error("Failed to parse saved terminal settings:", e);
            settings = DEFAULT_TERMINAL_SETTINGS;
        }
    } else {
        settings = DEFAULT_TERMINAL_SETTINGS;
    }
    document.getElementById('terminalFontFamily').value = settings.fontFamily;
    document.getElementById('terminalFontSize').value = settings.fontSize;
    return settings;
}

// --- 添加应用设置的函数 ---
function applyTerminalSettings() {
    saveTerminalSettings(); // 保存到 localStorage
    alertOk('设置已保存。新终端将使用新设置。');
    // 注意：要将设置应用到已存在的终端，需要更新所有 tabs 中的 term.options
    // 这是一个更复杂的操作，通常需要重新创建终端或逐一更新。
    // 这里仅保存设置，供后续新建的终端使用。
    // 如果需要更新现有终端，可以考虑添加一个 "重新加载所有终端" 的功能。
}

// 显示新建目录模态框
function showCreateDirModal() {
    if (!currentFileManagerServer) {
        alertErr('未选择服务器');
        return;
    }
    document.getElementById('newDirName').value = '';
    document.getElementById('createDirModal').classList.remove('hidden');
}

// 关闭新建目录模态框
function closeCreateDirModal() {
    document.getElementById('createDirModal').classList.add('hidden');
}

// 创建目录
async function createDirectory() {
    if (!currentFileManagerServer) {
        alertErr('未选择服务器');
        return;
    }

    const dirName = document.getElementById('newDirName').value.trim();
    if (!dirName) {
        alertWarn('请输入目录名称');
        return;
    }

    const fullPath = currentPath === '/' ? `/${dirName}` : `${currentPath}/${dirName}`;

    try {
        const response = await fetch(`/api/servers/${currentFileManagerServer.id}/mkdir`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ path: fullPath })
        });

        const result = await response.json();
        if (result.success) {
            alertOk('目录创建成功');
            closeCreateDirModal();
            listFiles(currentPath); // 刷新当前目录
        } else {
            alertErr('创建目录失败: ' + result.message);
        }
    } catch (error) {
        alertErr('请求失败: ' + error.message);
    }
}

// ===== 仪表盘功能 (Dashboard Functions) =====

// 仪表盘状态
let currentDashboardServerId = null;
let autoRefreshInterval = null;
let isDashboardFullscreen = false;

// 修改 switchPage 函数以支持仪表盘
// (找到您现有的 switchPage 函数并替换或修改它)
/*
function switchPage(page, el) {
    document.querySelectorAll('.nav .item').forEach(n => n.classList.remove('active'));
    if (el) el.classList.add('active');
    ['ssh','dashboard','files','settings'].forEach(p => { // 确保 'dashboard' 在数组中
        const sec = document.getElementById('page-'+p);
        if (!sec) return;
        if (p === page) {
            sec.classList.remove('hidden');
            // 如果切换到仪表盘页面，刷新服务器列表
            if (p === 'dashboard') {
                 // 确保 populateDashboardServerSelect 在 DOM 加载后可用
                 if (document.readyState === 'loading') {
                     document.addEventListener('DOMContentLoaded', populateDashboardServerSelect);
                 } else {
                     populateDashboardServerSelect();
                 }
            }
        } else {
            sec.classList.add('hidden');
        }
    });
    // 移除或注释掉旧的 if (page === 'files') {...} 逻辑
}
*/

// 如果您不想修改原始的 switchPage，可以添加一个专门用于仪表盘的函数
/*function switchToDashboard(el) {
    switchPage('dashboard', el);
    // 确保 populateDashboardServerSelect 在 DOM 加载后可用
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', populateDashboardServerSelect);
    } else {
        populateDashboardServerSelect();
    }
}*/

// 填充仪表盘服务器选择下拉框
async function populateDashboardServerSelect() {
    const selectElement = document.getElementById('dashboardServerSelect');
    if (!selectElement) {
        console.warn("Dashboard server select element not found.");
        return; // 如果页面未加载或元素不存在，则退出
    }
    const currentSelection = selectElement.value;
    selectElement.innerHTML = '<option value="">加载中...</option>';

    try {
        const servers = await fetchServers(); // 使用已有的函数获取服务器列表
        selectElement.innerHTML = '<option value="">选择服务器...</option>';
        servers.forEach(server => {
            const option = document.createElement('option');
            option.value = server.id;
            // 检查 server.name 是否为 null 或空字符串
            option.textContent = server.name ? server.name : `${server.host}:${server.port}`;
            selectElement.appendChild(option);
        });
        // 恢复之前的选择（如果服务器列表没有变化）
        if (currentSelection && servers.some(s => s.id == currentSelection)) {
            selectElement.value = currentSelection;
        }
    } catch (error) {
        console.error('填充仪表盘服务器列表失败:', error);
        selectElement.innerHTML = '<option value="">加载失败</option>';
        alertErr('无法加载服务器列表用于仪表盘: ' + error.message);
    }
}

// 加载并显示仪表盘数据
async function loadDashboardData() {
    const serverId = document.getElementById('dashboardServerSelect').value;
    const contentDiv = document.getElementById('dashboardContent');
    const overviewDiv = document.getElementById('dashboardOverview');

    if (!serverId) {
        contentDiv.innerHTML = `
            <div class="dashboard-placeholder">
                <i class="fa fa-chart-line"></i>
                <h3>选择服务器开始监控</h3>
                <p>从上方下拉列表中选择一个服务器来查看实时监控数据</p>
            </div>
        `;
        overviewDiv.style.display = 'none';
        return;
    }

    currentDashboardServerId = serverId;
    
    // 显示概览区域
    overviewDiv.style.display = 'flex';
    
    // 更新概览信息
    updateDashboardOverview(serverId);
    
    contentDiv.innerHTML = `
        <div class="dashboard-loading">
            <i class="fa fa-spinner fa-spin"></i>
            <p>正在加载仪表盘数据...</p>
        </div>
    `;

    try {
        // 并行获取指标和服务状态
        const [metricsRes, servicesRes] = await Promise.all([
            fetch(`/api/dashboard/server/${serverId}/metrics`),
            fetch(`/api/dashboard/server/${serverId}/services`)
        ]);

        if (!metricsRes.ok) {
            throw new Error(`获取指标失败 (HTTP ${metricsRes.status})`);
        }
        if (!servicesRes.ok) {
            throw new Error(`获取服务状态失败 (HTTP ${servicesRes.status})`);
        }

        const metricsData = await metricsRes.json();
        const servicesData = await servicesRes.json();

        if (!metricsData.success) {
            throw new Error(`获取指标失败: ${metricsData.message || '未知错误'}`);
        }
        if (!servicesData.success) {
            throw new Error(`获取服务状态失败: ${servicesData.message || '未知错误'}`);
        }

        renderDashboard(metricsData.data, servicesData.data);
        
        // 更新最后更新时间
        updateLastUpdateTime();

    } catch (error) {
        console.error('加载仪表盘数据失败:', error);
        contentDiv.innerHTML = `
            <div class="dashboard-error">
                <i class="fa fa-exclamation-triangle"></i>
                <p>加载仪表盘数据失败:</p>
                <p>${error.message}</p>
                <button class="btn ghost mt-16" onclick="loadDashboardData()"><i class="fa fa-sync"></i> 重试</button>
            </div>
        `;
    }
}

// 更新仪表盘概览信息
async function updateDashboardOverview(serverId) {
    try {
        // 获取服务器信息
        const serverRes = await fetch('/api/servers');
        const serverData = await serverRes.json();
        const server = serverData.find(s => s.id == serverId);
        
        if (server) {
            document.getElementById('serverName').textContent = server.name;
            document.getElementById('serverInfo').textContent = `${server.host}:${server.port} (${server.username})`;
        }
        
        // 更新连接状态
        const statusIndicator = document.getElementById('connectionStatus');
        statusIndicator.className = 'status-indicator connecting';
        
        // 获取系统信息
        try {
            const systemRes = await fetch(`/api/dashboard/server/${serverId}/system`);
            const systemData = await systemRes.json();
            
            if (systemData.success) {
                const system = systemData.data;
                document.getElementById('uptimeValue').textContent = formatUptime(system.uptime || 0);
                document.getElementById('loadValue').textContent = (system.loadAverage || [0,0,0])[0].toFixed(2);
                document.getElementById('processesValue').textContent = system.processCount || '--';
                document.getElementById('connectionsValue').textContent = system.connectionCount || '--';
                
                statusIndicator.className = 'status-indicator connected';
            }
        } catch (e) {
            console.warn('获取系统信息失败:', e);
            statusIndicator.className = 'status-indicator';
        }
        
    } catch (error) {
        console.error('更新概览信息失败:', error);
    }
}

// 格式化运行时间
function formatUptime(seconds) {
    if (!seconds) return '--';
    
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    
    if (days > 0) {
        return `${days}天 ${hours}时`;
    } else if (hours > 0) {
        return `${hours}时 ${minutes}分`;
    } else {
        return `${minutes}分钟`;
    }
}

// 更新最后更新时间
function updateLastUpdateTime() {
    const now = new Date();
    const timeString = now.toLocaleTimeString('zh-CN', { 
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    });
    document.getElementById('lastUpdate').textContent = `最后更新: ${timeString}`;
}

// 切换自动刷新
function toggleAutoRefresh() {
    const btn = document.getElementById('autoRefreshBtn');
    const icon = btn.querySelector('i');
    
    if (autoRefreshInterval) {
        clearInterval(autoRefreshInterval);
        autoRefreshInterval = null;
        icon.className = 'fa fa-play';
        btn.innerHTML = '<i class="fa fa-play"></i> 自动刷新';
        alertInfo('已停止自动刷新');
    } else {
        autoRefreshInterval = setInterval(() => {
            if (currentDashboardServerId) {
                loadDashboardData();
            }
        }, 30000); // 30秒刷新一次
        icon.className = 'fa fa-pause';
        btn.innerHTML = '<i class="fa fa-pause"></i> 停止刷新';
        alertOk('已开启自动刷新 (30秒)');
    }
}

// 切换仪表盘全屏模式
function toggleDashboardFullscreen() {
    const container = document.querySelector('.dashboard-container');
    const btn = document.getElementById('dashboardFullscreenBtn');
    if (!container || !btn) return;
    const icon = btn.querySelector('i');
    
    if (isDashboardFullscreen) {
        container.classList.remove('fullscreen');
        if (icon) icon.className = 'fa fa-expand';
        isDashboardFullscreen = false;
    } else {
        container.classList.add('fullscreen');
        if (icon) icon.className = 'fa fa-compress';
        isDashboardFullscreen = true;
    }
}

// 渲染仪表盘内容
// 渲染仪表盘内容 (增强版 - 支持 Docker 容器详情)
function renderDashboard(metrics, services) {
    const contentDiv = document.getElementById('dashboardContent');
    if (!metrics || typeof metrics !== 'object') {
        console.error("Invalid metrics data:", metrics);
        contentDiv.innerHTML = `<div class="dashboard-error"><i class="fa fa-exclamation-circle"></i><p>接收到无效的指标数据格式。</p></div>`;
        return;
    }
    if (!services || typeof services !== 'object') {
        console.error("Invalid services data:", services);
        contentDiv.innerHTML = `<div class="dashboard-error"><i class="fa fa-exclamation-circle"></i><p>接收到无效的服务状态数据格式。</p></div>`;
        return;
    }

    // --- 生成服务列表的 HTML，为 Docker 添加特殊 ID 和类 ---
    let serviceListHtml = '';
    let hasServices = false;
    for (const [serviceName, status] of Object.entries(services)) {
        if (serviceName === 'success' || serviceName === 'message') continue;
        hasServices = true;

        let serviceIcon = 'fa-cog';
        const lowerName = serviceName.toLowerCase();
        if (lowerName.includes('mysql') || lowerName.includes('sql')) serviceIcon = 'fa-database';
        else if (lowerName.includes('redis')) serviceIcon = 'fa-bolt';
        else if (lowerName.includes('docker')) serviceIcon = 'fa-box'; // Docker 图标

        let displayStatus = '未知';
        let statusClass = 'unknown';
        const lowerStatus = (status || '').toString().toLowerCase().trim();
        if (lowerStatus === 'active' || lowerStatus === 'running') {
            displayStatus = '运行中';
            statusClass = 'active';
        } else if (lowerStatus === 'inactive' || lowerStatus === 'dead' || lowerStatus === 'failed') {
            displayStatus = '已停止';
            statusClass = 'inactive';
        } else if (lowerStatus !== '') {
            displayStatus = lowerStatus;
        }

        // --- 为 Docker 服务项添加特殊属性 ---
        const isDocker = lowerName.includes('docker');
        const dataAttrs = isDocker ? `id="docker-service-item" class="docker-service-item" data-server-id="${currentDashboardServerId}"` : '';

        serviceListHtml += `
            <li class="service-status-item" ${dataAttrs}>
                <span class="service-name"><i class="fa ${serviceIcon}"></i> ${serviceName}</span>
                <span class="service-status ${statusClass}">${displayStatus}</span>
            </li>
        `;
    }
    if (!hasServices) {
        serviceListHtml = '<li class="service-status-item"><span>未配置监控服务</span></li>';
    }

    contentDiv.innerHTML = `
        <div class="dashboard-grid">
            <!-- CPU Widget -->
            <div class="dashboard-widget">
                <div class="dashboard-widget-header">
                    <h3><i class="fa fa-microchip"></i> CPU 使用率</h3>
                </div>
                <div class="dashboard-widget-content">
                    <div id="cpuChart" class="dashboard-chart-container"></div>
                </div>
            </div>

            <!-- Memory Widget -->
            <div class="dashboard-widget">
                <div class="dashboard-widget-header">
                    <h3><i class="fa fa-memory"></i> 内存使用率</h3>
                </div>
                <div class="dashboard-widget-content">
                    <div id="memoryChart" class="dashboard-chart-container"></div>
                </div>
            </div>

            <!-- Disk Widget -->
            <div class="dashboard-widget">
                <div class="dashboard-widget-header">
                    <h3><i class="fa fa-hard-drive"></i> 磁盘使用率</h3>
                </div>
                <div class="dashboard-widget-content">
                    <div id="diskChart" class="dashboard-chart-container"></div>
                </div>
            </div>

            <!-- Services Widget -->
            <div class="dashboard-widget">
                <div class="dashboard-widget-header">
                    <h3><i class="fa fa-cogs"></i> 服务状态</h3>
                </div>
                <div class="dashboard-widget-content">
                    <ul id="serviceStatusList" class="service-status-list">
                        ${serviceListHtml}
                    </ul>
                    <!-- Docker Containers Detail Section (初始隐藏) -->
                    <div id="dockerContainersDetail" class="docker-containers-detail hidden">
                        <div class="detail-header">
                            <h4><i class="fa fa-boxes"></i> Docker 容器</h4>
                            <button class="btn ghost btn-sm" id="refreshDockerBtn"><i class="fa fa-sync"></i> 刷新</button>
                        </div>
                        <div id="dockerContainersList" class="containers-list">
                            <div class="alert info">点击加载容器信息...</div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    `;

    // --- 初始化 ECharts 图表 ---
    let cpuChart, memoryChart, diskChart;
    try {
        cpuChart = echarts.init(document.getElementById('cpuChart'));
        memoryChart = echarts.init(document.getElementById('memoryChart'));
        diskChart = echarts.init(document.getElementById('diskChart'));
    } catch (initError) {
        console.error("初始化 ECharts 失败:", initError);
        contentDiv.innerHTML = `<div class="dashboard-error"><i class="fa fa-exclamation-circle"></i><p>ECharts 初始化失败。请检查库是否正确加载。</p></div>`;
        return;
    }

    // --- 配置并设置图表数据 ---
    const createGaugeOption = (title, value) => ({
        backgroundColor: 'transparent',
        series: [{
            type: 'gauge',
            startAngle: 180,
            endAngle: 0,
            min: 0,
            max: 100,
            splitNumber: 5,
            radius: '80%',
            center: ['50%', '60%'],
            axisLine: {
                lineStyle: {
                    width: 20,
                    color: [
                        [0.3, '#22c55e'],
                        [0.7, '#f59e0b'],
                        [1, '#ef4444']
                    ]
                }
            },
            pointer: {
                show: true,
                icon: 'path://M2 0 L4 0 L6 110 L0 110 Z',
                width: 6,
                length: '70%',
                offsetCenter: [0, '6%'],
                itemStyle: { color: '#60a5fa' }
            },
            axisTick: { 
                show: false 
            },
            splitLine: { 
                show: false 
            },
            axisLabel: {
                show: true,
                distance: 30,
                color: '#94a3b8',
                fontSize: 12,
                fontWeight: '500'
            },
            detail: {
                show: true,
                offsetCenter: [0, '26%'],
                fontSize: 18,
                fontWeight: '700',
                formatter: '{value}%',
                color: '#3b82f6',
                backgroundColor: 'rgba(59, 130, 246, 0.08)',
                borderRadius: 8,
                padding: [4, 10],
                borderColor: 'rgba(59, 130, 246, 0.25)',
                borderWidth: 1
            },
            title: {
                show: true,
                offsetCenter: [0, '78%'],
                fontSize: 13,
                fontWeight: '600',
                color: '#cbd5e1'
            },
            data: [{ 
                value: value, 
                name: title,
                itemStyle: {
                    color: value > 80 ? '#ef4444' : value > 60 ? '#f59e0b' : '#22c55e'
                }
            }]
        }]
    });

    const cpuValue = (metrics.cpu !== undefined && metrics.cpu >= 0) ? Math.round(metrics.cpu) : 0;
    const memValue = (metrics.memory !== undefined && metrics.memory >= 0) ? Math.round(metrics.memory) : 0;
    const diskValue = (metrics.disk !== undefined && metrics.disk >= 0) ? Math.round(metrics.disk) : 0;

    // 平滑动画过渡
    cpuChart.setOption(createGaugeOption('CPU', cpuValue), { notMerge: true, lazyUpdate: true });
    memoryChart.setOption(createGaugeOption('内存', memValue), { notMerge: true, lazyUpdate: true });
    diskChart.setOption(createGaugeOption('磁盘', diskValue), { notMerge: true, lazyUpdate: true });

    // --- 设置窗口大小调整监听器 ---
    const handleResize = () => {
        if (cpuChart) cpuChart.resize();
        if (memoryChart) memoryChart.resize();
        if (diskChart) diskChart.resize();
    };
    window.addEventListener('resize', handleResize);
}

// --- 新增：加载并显示 Docker 容器列表 ---
async function loadDockerContainers(serverId, containerElement, refreshButtonElement) {
    if (!containerElement || !refreshButtonElement) return;

    const originalBtnHtml = refreshButtonElement.innerHTML;
    refreshButtonElement.innerHTML = '<i class="fa fa-spinner fa-spin"></i>';
    refreshButtonElement.disabled = true;

    containerElement.innerHTML = '<div class="alert info">正在加载容器列表...</div>';

    try {
        console.log('正在加载 Docker 容器，服务器ID:', serverId);
        const response = await fetch(`/api/dashboard/server/${serverId}/docker/containers`);
        const data = await response.json();

        console.log('Docker 容器数据:', data);

        if (data.success && Array.isArray(data.data)) {
            console.log('容器列表:', data.data);
            displayDockerContainers(data.data, containerElement);
        } else {
            throw new Error(data.message || '获取容器列表失败');
        }
    } catch (error) {
        console.error("加载 Docker 容器失败:", error);
        containerElement.innerHTML = `<div class="alert error">加载容器列表失败: ${error.message}</div>`;
    } finally {
        refreshButtonElement.innerHTML = originalBtnHtml;
        refreshButtonElement.disabled = false;
    }
}

// --- 渲染 Docker 容器列表 ---
function displayDockerContainers(containers, containerElement) {
    console.log('开始渲染 Docker 容器列表，容器数量:', containers.length);
    console.log('容器数据:', containers);
    
    if (!Array.isArray(containers) || containers.length === 0) {
        containerElement.innerHTML = `
            <div class="alert info">
                <i class="fa fa-info-circle"></i>
                <p>没有找到容器</p>
            </div>
        `;
        return;
    }

    let html = `
        <div class="container-grid-header">
            <div><i class="fa fa-tag"></i> 名称/ID</div>
            <div><i class="fa fa-cube"></i> 镜像</div>
            <div><i class="fa fa-circle"></i> 状态</div>
            <div><i class="fa fa-network-wired"></i> 端口</div>
            <div><i class="fa fa-cogs"></i> 操作</div>
        </div>
        <div class="container-grid">
    `;

    containers.forEach(container => {
        console.log('处理容器:', container);
        const isRunning = container.isRunning;
        console.log('容器运行状态:', isRunning, '类型:', typeof isRunning);
        const statusClass = isRunning ? 'status-running' : 'status-stopped';
        const statusText = isRunning ? '运行中' : '已停止';
        const statusIcon = isRunning ? 'fa-play' : 'fa-stop';

        // 端口映射：使用单个图标，悬浮展示全部“外部端口→容器端口”
        // 使用文字徽章 + 计数，附加原生 title 与 CSS tooltip 双保险
        let portsHtml = '<span class="port-badge more has-tooltip" data-tooltip="未映射" title="未映射">0</span>';
        const mappings = extractPortMappings(container.ports);
        if (mappings.length > 0) {
            const all = mappings.map(m => `${m.hostPort}→${m.containerPort}`).join(', ');
            const count = mappings.length;
            portsHtml = `<span class="port-badge has-tooltip" data-tooltip="${escapeHtml(all)}" title="${escapeHtml(all)}">${count}</span>`;
        }

        // 处理镜像名称显示
        const imageName = container.image || '未知';
        const shortImageName = imageName.length > 20 ? imageName.substring(0, 20) + '...' : imageName;

        // 处理容器名称显示
        const containerName = container.name || '未命名';
        const shortName = containerName.length > 15 ? containerName.substring(0, 15) + '...' : containerName;

        html += `
            <div class="container-row ${isRunning ? 'running' : 'stopped'}" data-container-id="${container.id}">
                <div class="container-cell" title="${containerName} (${container.id})">
                    <div class="container-name">${shortName}</div>
                    <div class="container-id">${container.id.substring(0, 12)}...</div>
                </div>
                <div class="container-cell" title="${imageName}">
                    <div class="container-image">${shortImageName}</div>
                </div>
                <div class="container-cell">
                    <span class="status-badge ${statusClass}">
                        <i class="fa ${statusIcon}"></i>
                        ${statusText}
                    </span>
                </div>
                <div class="container-cell">
                    <div class="container-ports">${portsHtml}</div>
                </div>
                <div class="container-cell">
                    <div class="container-actions">
                        ${isRunning ? 
                            `<button class="container-action-btn stop" onclick="containerAction('${container.id}', 'stop')" title="停止">
                                <i class="fa fa-stop"></i>
                            </button>
                            <button class="container-action-btn restart" onclick="containerAction('${container.id}', 'restart')" title="重启">
                                <i class="fa fa-redo"></i>
                            </button>` :
                            `<button class="container-action-btn start" onclick="containerAction('${container.id}', 'start')" title="启动">
                                <i class="fa fa-play"></i>
                            </button>`
                        }
                        <button class="container-action-btn" onclick="showContainerLogs('${container.id}')" title="查看日志">
                            <i class="fa fa-file-text"></i>
                        </button>
                    </div>
                </div>
            </div>
        `;
    });

    html += '</div>'; // Close .container-grid
    containerElement.innerHTML = html;
}

// ===== Docker 抽屉逻辑 =====
function openDockerDrawer(serverId) {
    if (!serverId) return;
    currentDashboardServerId = serverId;
    const backdrop = document.getElementById('dockerDrawerBackdrop');
    const drawer = document.getElementById('dockerDrawer');
    const list = document.getElementById('dockerDrawerList');
    const serverInfo = document.getElementById('dockerDrawerServerInfo');

    // 显示抽屉
    backdrop.classList.remove('hidden');
    drawer.classList.remove('hidden');
    setTimeout(() => drawer.classList.add('open'), 0);

    // 服务器信息（从选择器取文本，或留空）
    const select = document.getElementById('dashboardServerSelect');
    if (select) {
        const opt = Array.from(select.options).find(o => o.value == serverId);
        if (opt) serverInfo.textContent = opt.textContent;
    }

    // 初始加载
    const refreshBtn = document.getElementById('dockerDrawerRefresh');
    list.innerHTML = '<div class="alert info">正在加载容器列表...</div>';
    loadDockerContainers(serverId, list, refreshBtn);
}

async function refreshDockerDrawer(serverId) {
    if (!serverId) return;
    const list = document.getElementById('dockerDrawerList');
    const refreshBtn = document.getElementById('dockerDrawerRefresh');
    await loadDockerContainers(serverId, list, refreshBtn);
}

function closeDockerDrawer() {
    const backdrop = document.getElementById('dockerDrawerBackdrop');
    const drawer = document.getElementById('dockerDrawer');
    drawer.classList.remove('open');
    setTimeout(() => {
        drawer.classList.add('hidden');
        backdrop.classList.add('hidden');
    }, 200);
}

// --- 容器操作函数 ---
async function containerAction(containerId, action) {
    if (!currentDashboardServerId) {
        alertErr('请先选择服务器');
        return;
    }

    const actionText = {
        'start': '启动',
        'stop': '停止',
        'restart': '重启'
    }[action] || action;

    try {
        showToast('info', '操作中', `正在${actionText}容器 ${containerId.substring(0, 12)}...`);
        
        const response = await fetch(`/api/dashboard/server/${currentDashboardServerId}/docker/container/${containerId}/${action}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            }
        });

        const data = await response.json();
        
        if (data.success) {
            showToast('success', '操作成功', `容器已${actionText}`);
            // 刷新容器列表
            const dockerListContainer = document.getElementById('dockerContainersList');
            const refreshDockerBtn = document.getElementById('refreshDockerBtn');
            if (dockerListContainer && refreshDockerBtn) {
                await loadDockerContainers(currentDashboardServerId, dockerListContainer, refreshDockerBtn);
            }
        } else {
            throw new Error(data.message || `${actionText}失败`);
        }
    } catch (error) {
        console.error(`容器${action}失败:`, error);
        showToast('error', '操作失败', `${actionText}容器失败: ${error.message}`);
    }
}

// --- 显示容器日志 ---
async function showContainerLogs(containerId) {
    if (!currentDashboardServerId) {
        alertErr('请先选择服务器');
        return;
    }

    try {
        showToast('info', '加载中', '正在获取容器日志...');
        
        const response = await fetch(`/api/dashboard/server/${currentDashboardServerId}/docker/container/${containerId}/logs`);
        const data = await response.json();
        
        if (data.success) {
            // 创建日志查看模态框
            const modal = document.createElement('div');
            modal.className = 'modal';
            modal.innerHTML = `
                <div class="modal-content" style="max-width: 800px; max-height: 600px;">
                    <div class="modal-header">
                        <h3><i class="fa fa-file-text"></i> 容器日志 - ${containerId.substring(0, 12)}</h3>
                        <button class="btn ghost" onclick="this.closest('.modal').remove()">
                            <i class="fa fa-times"></i>
                        </button>
                    </div>
                    <div class="modal-body">
                        <div class="log-container" style="background: #1a1a1a; color: #00ff00; font-family: 'Courier New', monospace; padding: 16px; border-radius: 8px; max-height: 400px; overflow-y: auto; white-space: pre-wrap; font-size: 12px;">
                            ${data.data || '暂无日志'}
                        </div>
                    </div>
                    <div class="modal-footer">
                        <button class="btn primary" onclick="this.closest('.modal').remove()">关闭</button>
                    </div>
                </div>
            `;
            
            document.body.appendChild(modal);
            showToast('success', '加载完成', '容器日志已显示');
        } else {
            throw new Error(data.message || '获取日志失败');
        }
    } catch (error) {
        console.error('获取容器日志失败:', error);
        showToast('error', '加载失败', `获取日志失败: ${error.message}`);
    }
}

// ===== Init =====
document.addEventListener('DOMContentLoaded', () => {
    // 恢复主题设置
    const savedTheme = localStorage.getItem('webssh-theme');
    if (savedTheme === 'light') {
        document.body.classList.add('theme-light');
        document.querySelector('.side-actions .btn.ghost i').className = 'fa fa-sun';
    }
    // 恢复背景设置
    const savedBgType = localStorage.getItem('webssh-bg-type') || 'default';
    document.getElementById('backgroundType').value = savedBgType;
    if (savedBgType !== 'default') {
        document.getElementById('backgroundImageRow').style.display = 'grid';
    }
    applyBackgroundSettings(); // 应用背景
    fetchServers();
    refreshFilesPage();
    loadTerminalSettings();
    // 创建默认终端标签
    setTimeout(createNewTab, 500);

    // 为路径显示区域添加点击事件以激活输入框
    document.getElementById('currentPathDisplay').addEventListener('click', activatePathInput);

    // --- 新增：为文件列表容器添加键盘事件监听 (用于 Ctrl+A 全选等) ---
    const fileGridContainer = document.getElementById('fileGridContainer');
    if (fileGridContainer) {
        fileGridContainer.addEventListener('keydown', function(e) {
            if ((e.ctrlKey || e.metaKey) && e.key === 'a') {
                e.preventDefault();
                // 全选
                selectedFiles.clear();
                document.querySelectorAll('#fileList .file-card').forEach(card => {
                    selectedFiles.add(card.dataset.name);
                });
                if (selectedFiles.size > 0) {
                    // 设置 lastSelectedFile 为最后一个选中的
                    lastSelectedFile = Array.from(selectedFiles)[selectedFiles.size - 1];
                }
                updateFileCardSelectionUI();
                updateMultiSelectToolbar();
            }
        });
        // 确保容器可以获取焦点
        fileGridContainer.setAttribute('tabindex', '0');
    }

    // 绑定终端工具栏按钮（替代内联 onclick）
    const btnNewTab = document.getElementById('btnNewTab');
    btnNewTab && btnNewTab.addEventListener('click', createNewTab);
    const btnTermFull = document.getElementById('terminalFullscreenBtn');
    btnTermFull && btnTermFull.addEventListener('click', toggleTerminalFullscreen);
    const btnClear = document.getElementById('btnClearTerm');
    btnClear && btnClear.addEventListener('click', clearActive);
    const btnToggleLog = document.getElementById('btnToggleLog');
    btnToggleLog && btnToggleLog.addEventListener('click', toggleLogPanel);
    const btnCmdHistory = document.getElementById('btnCommandHistory');
    btnCmdHistory && btnCmdHistory.addEventListener('click', openCommandHistory);
    const btnSearchHistory = document.getElementById('btnSearchHistory');
    btnSearchHistory && btnSearchHistory.addEventListener('click', searchCommandHistory);
    const btnClearHistory = document.getElementById('btnClearHistory');
    btnClearHistory && btnClearHistory.addEventListener('click', clearCommandHistory);
    const btnCloseHistory = document.getElementById('btnCloseHistory');
    btnCloseHistory && btnCloseHistory.addEventListener('click', closeCommandHistory);
    const btnRefreshHistory = document.getElementById('btnRefreshHistory');
    btnRefreshHistory && btnRefreshHistory.addEventListener('click', () => refreshCommandHistory());

    // 仪表盘按钮
    const refreshBtn = document.getElementById('refreshBtn');
    refreshBtn && refreshBtn.addEventListener('click', loadDashboardData);
    const autoBtn = document.getElementById('autoRefreshBtn');
    autoBtn && autoBtn.addEventListener('click', toggleAutoRefresh);
    const dashFullBtn = document.getElementById('dashboardFullscreenBtn');
    dashFullBtn && dashFullBtn.addEventListener('click', toggleDashboardFullscreen);
});

// 全局唯一 resize（节流）
let __resizeTimer = null;
window.addEventListener('resize', () => {
    if (__resizeTimer) clearTimeout(__resizeTimer);
    __resizeTimer = setTimeout(() => {
        const t = getActive();
        if (t) {
            t.fitAddon.fit();
            updateStatus(t.term);
            if (stompClient && connected) {
                stompClient.send('/app/ssh/resize', {}, JSON.stringify({ cols: t.term.cols, rows: t.term.rows }));
            }
        }
    }, 120);
});

// 背景类型选择变化事件 ---
document.getElementById('backgroundType').addEventListener('change', function() {
    const row = document.getElementById('backgroundImageRow');
    if (this.value !== 'default') {
        row.style.display = 'grid';
    } else {
        row.style.display = 'none';
    }
});

// ESC键退出全屏
document.addEventListener('keydown', function(event) {
    if (event.key === 'Escape') {
        if (isFullscreen) {
            toggleTerminalFullscreen();
        }
        if (isDashboardFullscreen) {
            toggleDashboardFullscreen();
        }
    }
});

// 全局快捷键
document.addEventListener('keydown', function(e) {
    const isMac = navigator.platform.toUpperCase().includes('MAC');
    const mod = isMac ? e.metaKey : e.ctrlKey;

    // 搜索 (Ctrl/Cmd + F)
    if (mod && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        showSearchBar();
        return;
    }

    // 清屏 (Ctrl/Cmd + K)
    if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        clearActive();
        return;
    }

    // 搜索导航：Enter / Shift+Enter 当搜索栏可见时
    const bar = document.getElementById('termSearchBar');
    if (bar && !bar.classList.contains('hidden')) {
        if (e.key === 'Enter' && e.shiftKey) {
            e.preventDefault();
            doSearchPrev();
            return;
        }
        if (e.key === 'Enter') {
            e.preventDefault();
            doSearchNext();
            return;
        }
    }

    // 标签切换 Alt + ArrowLeft/Right or Alt + ArrowUp/Down
    if (e.altKey && ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) {
        e.preventDefault();
        if (!tabs.length) return;
        const idx = tabs.findIndex(t => t.id === activeTab);
        if (idx === -1) return;
        const dir = (e.key === 'ArrowLeft' || e.key === 'ArrowUp') ? -1 : 1;
        const next = (idx + dir + tabs.length) % tabs.length;
        activateTab(tabs[next].id);
        return;
    }
});

// 单次绑定：Docker 交互（避免在 renderDashboard 内重复绑定）
document.addEventListener('click', async function(event) {
    const dockerServiceItem = event.target.closest('#docker-service-item');
    if (dockerServiceItem) {
        const serverId = dockerServiceItem.dataset.serverId;
        openDockerDrawer(serverId);
        return;
    }
    if (event.target.closest('#dockerDrawerRefresh')) {
        const serverId = currentDashboardServerId;
        await refreshDockerDrawer(serverId);
        return;
    }
});

// 暴露给全局（供内联 onclick 使用）
window.fitActiveTerminal = fitActiveTerminal;
window.toggleTerminalFullscreen = toggleTerminalFullscreen;
window.toggleDashboardFullscreen = toggleDashboardFullscreen;

// 为路径显示区域添加点击事件以激活输入框
document.getElementById('currentPathDisplay').addEventListener('click', activatePathInput);
// ===== 在线文件编辑器 =====
let monacoEditor = null;
let editorCurrentPath = null;
let editorCurrentServerId = null;

// 可编辑的文本文件扩展名
const TEXT_EXTENSIONS = new Set([
    'txt','log','md','json','xml','yaml','yml','toml','ini','conf','cfg',
    'sh','bash','zsh','fish','py','js','ts','java','go','rs','c','cpp','h',
    'html','htm','css','scss','less','sql','env','properties','gradle','pom',
    'dockerfile','gitignore','gitattributes','editorconfig','htaccess'
]);

function isTextFile(filename) {
    const ext = filename.split('.').pop().toLowerCase();
    return TEXT_EXTENSIONS.has(ext);
}

function getMonacoLanguage(filename) {
    const ext = filename.split('.').pop().toLowerCase();
    const map = {
        js:'javascript', ts:'typescript', py:'python', java:'java', go:'go',
        rs:'rust', c:'c', cpp:'cpp', h:'c', sh:'shell', bash:'shell',
        html:'html', htm:'html', css:'css', scss:'scss', less:'less',
        json:'json', xml:'xml', yaml:'yaml', yml:'yaml', toml:'ini',
        sql:'sql', md:'markdown', dockerfile:'dockerfile'
    };
    return map[ext] || 'plaintext';
}

async function openFileEditor() {
    document.getElementById('fileContextMenu').classList.remove('show');
    if (!selectedFile || selectedFile.isDirectory) {
        alertWarn('请选择一个文件');
        return;
    }
    if (!isTextFile(selectedFile.name)) {
        alertWarn('该文件类型不支持在线编辑（仅支持文本文件）');
        return;
    }
    const serverId = currentFileManagerServer.id;
    const fullPath = currentPath === '/' ? `/${selectedFile.name}` : `${currentPath}/${selectedFile.name}`;

    try {
        const res = await fetch(`/api/servers/${serverId}/file/content?path=${encodeURIComponent(fullPath)}`);
        const data = await res.json();
        if (!data.success) throw new Error(data.message);

        editorCurrentPath = fullPath;
        editorCurrentServerId = serverId;
        document.getElementById('editorFileName').textContent = fullPath;
        document.getElementById('fileEditorModal').classList.remove('hidden');

        initMonacoEditor(data.data, getMonacoLanguage(selectedFile.name));
    } catch (e) {
        alertErr('打开文件失败: ' + e.message);
    }
}

function initMonacoEditor(content, language) {
    const container = document.getElementById('monacoContainer');
    if (monacoEditor) {
        monacoEditor.dispose();
        monacoEditor = null;
    }
    container.innerHTML = '';

    require.config({ paths: { vs: 'https://cdn.jsdelivr.net/npm/monaco-editor@0.45.0/min/vs' } });
    require(['vs/editor/editor.main'], function () {
        monacoEditor = monaco.editor.create(container, {
            value: content,
            language: language,
            theme: document.body.classList.contains('theme-light') ? 'vs' : 'vs-dark',
            fontSize: 14,
            minimap: { enabled: false },
            automaticLayout: true,
            scrollBeyondLastLine: false
        });
    });
}

async function saveEditorFile() {
    if (!monacoEditor || !editorCurrentPath || !editorCurrentServerId) return;
    const content = monacoEditor.getValue();
    try {
        const res = await fetch(`/api/servers/${editorCurrentServerId}/file/content?path=${encodeURIComponent(editorCurrentPath)}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ content })
        });
        const data = await res.json();
        if (data.success) alertOk('文件保存成功');
        else throw new Error(data.message);
    } catch (e) {
        alertErr('保存失败: ' + e.message);
    }
}

function closeFileEditorModal() {
    document.getElementById('fileEditorModal').classList.add('hidden');
    if (monacoEditor) { monacoEditor.dispose(); monacoEditor = null; }
    editorCurrentPath = null;
    editorCurrentServerId = null;
}

document.addEventListener('DOMContentLoaded', () => {
    const saveBtn = document.getElementById('saveFileBtn');
    const closeBtn = document.getElementById('closeEditorBtn');
    if (saveBtn) saveBtn.addEventListener('click', saveEditorFile);
    if (closeBtn) closeBtn.addEventListener('click', closeFileEditorModal);
});

// ===== 定时任务管理 =====
let schedulerServers = [];

async function loadSchedulerPage() {
    await loadSchedulerServers();
    await refreshSchedulerTable();
}

async function loadSchedulerServers() {
    try {
        const res = await fetch('/api/servers');
        schedulerServers = await res.json();
        const sel = document.getElementById('taskServerId');
        if (sel) {
            sel.innerHTML = schedulerServers.map(s =>
                `<option value="${s.id}">${s.name || s.host}:${s.port}</option>`
            ).join('');
        }
    } catch (e) { console.error('加载服务器列表失败', e); }
}

async function refreshSchedulerTable() {
    const tbody = document.getElementById('schedulerTableBody');
    if (!tbody) return;
    try {
        const res = await fetch('/api/scheduled-tasks');
        const data = await res.json();
        if (!data.success) throw new Error(data.message);
        const tasks = data.data;
        if (tasks.length === 0) {
            tbody.innerHTML = '<tr><td colspan="6" style="padding:16px;text-align:center;color:var(--muted);">暂无定时任务，点击「新建任务」创建</td></tr>';
            return;
        }
        tbody.innerHTML = tasks.map(t => {
            const server = schedulerServers.find(s => s.id == t.serverId);
            const serverName = server ? (server.name || server.host) : `ID:${t.serverId}`;
            const lastRun = t.lastRun ? new Date(t.lastRun).toLocaleString() : '从未执行';
            const statusBadge = t.enabled
                ? '<span style="color:var(--acc-2);font-size:12px;"><i class="fa fa-circle"></i> 启用</span>'
                : '<span style="color:var(--muted);font-size:12px;"><i class="fa fa-circle"></i> 禁用</span>';
            return `<tr style="border-bottom:1px solid var(--border);">
                <td style="padding:8px;">${escHtml(t.name)}</td>
                <td style="padding:8px;">${escHtml(serverName)}</td>
                <td style="padding:8px;font-family:monospace;font-size:12px;">${escHtml(t.cronExpr)}</td>
                <td style="padding:8px;">${statusBadge}</td>
                <td style="padding:8px;font-size:12px;color:var(--muted);">${lastRun}</td>
                <td style="padding:8px;">
                    <div style="display:flex;gap:4px;">
                        <button class="btn ghost" style="font-size:11px;padding:2px 8px;" onclick="runTaskNow(${t.id})" title="立即执行"><i class="fa fa-play"></i></button>
                        <button class="btn ghost" style="font-size:11px;padding:2px 8px;" onclick="toggleTask(${t.id})" title="${t.enabled ? '禁用' : '启用'}"><i class="fa fa-${t.enabled ? 'pause' : 'play-circle'}"></i></button>
                        <button class="btn ghost" style="font-size:11px;padding:2px 8px;" onclick="openEditTaskModal(${t.id})" title="编辑"><i class="fa fa-edit"></i></button>
                        <button class="btn ghost" style="font-size:11px;padding:2px 8px;color:var(--danger);" onclick="deleteTask(${t.id})" title="删除"><i class="fa fa-trash"></i></button>
                    </div>
                </td>
            </tr>`;
        }).join('');
    } catch (e) {
        tbody.innerHTML = `<tr><td colspan="6" style="padding:16px;text-align:center;color:var(--danger);">加载失败: ${e.message}</td></tr>`;
    }
}

function escHtml(str) {
    return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
}

function openCreateTaskModal() {
    document.getElementById('taskModalTitle').textContent = '新建定时任务';
    document.getElementById('taskId').value = '';
    document.getElementById('taskName').value = '';
    document.getElementById('taskCommand').value = '';
    document.getElementById('taskCron').value = '0 */5 * * * *';
    document.getElementById('taskEnabled').checked = true;
    loadSchedulerServers();
    document.getElementById('taskModal').classList.remove('hidden');
}

async function openEditTaskModal(id) {
    const res = await fetch('/api/scheduled-tasks');
    const data = await res.json();
    const task = data.data.find(t => t.id === id);
    if (!task) return;
    document.getElementById('taskModalTitle').textContent = '编辑定时任务';
    document.getElementById('taskId').value = task.id;
    document.getElementById('taskName').value = task.name;
    document.getElementById('taskCommand').value = task.command;
    document.getElementById('taskCron').value = task.cronExpr;
    document.getElementById('taskEnabled').checked = !!task.enabled;
    await loadSchedulerServers();
    document.getElementById('taskServerId').value = task.serverId;
    document.getElementById('taskModal').classList.remove('hidden');
}

function closeTaskModal() {
    document.getElementById('taskModal').classList.add('hidden');
}

async function saveTask() {
    const id = document.getElementById('taskId').value;
    const payload = {
        name: document.getElementById('taskName').value.trim(),
        serverId: parseInt(document.getElementById('taskServerId').value),
        command: document.getElementById('taskCommand').value.trim(),
        cronExpr: document.getElementById('taskCron').value.trim(),
        enabled: document.getElementById('taskEnabled').checked
    };
    if (!payload.name || !payload.command || !payload.cronExpr) {
        alertWarn('请填写任务名称、命令和Cron表达式');
        return;
    }
    try {
        const url = id ? `/api/scheduled-tasks/${id}` : '/api/scheduled-tasks';
        const method = id ? 'PUT' : 'POST';
        const res = await fetch(url, { method, headers: {'Content-Type':'application/json'}, body: JSON.stringify(payload) });
        const data = await res.json();
        if (!data.success) throw new Error(data.message);
        alertOk(id ? '任务已更新' : '任务已创建');
        closeTaskModal();
        refreshSchedulerTable();
    } catch (e) { alertErr('保存失败: ' + e.message); }
}

async function runTaskNow(id) {
    try {
        const res = await fetch(`/api/scheduled-tasks/${id}/run`, { method: 'POST' });
        const data = await res.json();
        if (data.success) {
            alertOk('执行完成');
            refreshSchedulerTable();
        } else throw new Error(data.message);
    } catch (e) { alertErr('执行失败: ' + e.message); }
}

async function toggleTask(id) {
    try {
        const res = await fetch(`/api/scheduled-tasks/${id}/toggle`, { method: 'PUT' });
        const data = await res.json();
        if (data.success) { refreshSchedulerTable(); }
        else throw new Error(data.message);
    } catch (e) { alertErr('操作失败: ' + e.message); }
}

async function deleteTask(id) {
    if (!confirm('确认删除该定时任务？')) return;
    try {
        const res = await fetch(`/api/scheduled-tasks/${id}`, { method: 'DELETE' });
        const data = await res.json();
        if (data.success) { alertOk('已删除'); refreshSchedulerTable(); }
        else throw new Error(data.message);
    } catch (e) { alertErr('删除失败: ' + e.message); }
}
