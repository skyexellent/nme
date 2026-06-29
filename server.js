const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const DATA_FILE = path.join(__dirname, 'data.json');

// ==================== ХРАНИЛИЩЕ ДАННЫХ ====================
let data = {
    users: {},
    messages: {},
    groups: {},
    channels: {},
    stories: {},
    pinnedMessages: {},
    userSettings: {},
    inviteLinks: {},
    savedMessages: {},
    notes: {},
    drafts: {},
    folders: {},
    blockList: {},
    muteList: {},
    archiveList: {},
    contacts: {},
    views: {},
    verifications: {}
};

// ==================== ЗАГРУЗКА ДАННЫХ ====================
try {
    if (fs.existsSync(DATA_FILE)) {
        const saved = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
        Object.assign(data, saved);
        console.log('✅ Данные загружены. Пользователей:', Object.keys(data.users).length);
        console.log('📢 Каналов:', Object.keys(data.channels).length);
    }
} catch (e) { console.log('🆕 Начинаем с чистыми данными'); }

// ==================== СОХРАНЕНИЕ ДАННЫХ ====================
function saveData() {
    try { fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2)); }
    catch (e) { console.error('❌ Ошибка сохранения:', e.message); }
}

// ==================== АКТИВНЫЕ ПОДКЛЮЧЕНИЯ ====================
const clients = new Map();

// ==================== ПАПКА ДЛЯ ЗАГРУЗОК ====================
const uploadsDir = path.join(__dirname, 'uploads');
try { if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir); } catch (e) {}

// ==================== MIME ТИПЫ ====================
const mimeTypes = {
    '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
    '.gif': 'image/gif', '.svg': 'image/svg+xml', '.webp': 'image/webp',
    '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.webm': 'video/webm',
    '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
    '.ogg': 'audio/ogg', '.flac': 'audio/flac', '.pdf': 'application/pdf',
    '.zip': 'application/zip', '.txt': 'text/plain; charset=utf-8'
};

// ==================== HTTP СЕРВЕР ====================
const server = http.createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    res.setHeader('Access-Control-Max-Age', '86400');

    if (req.method === 'OPTIONS') { res.writeHead(200); res.end(); return; }

    const timestamp = new Date().toISOString().substring(11, 19);
    console.log(`[${timestamp}] ${req.method} ${req.url}`);

    if (req.url === '/' || req.url === '/index.html') {
        serveFile(res, 'index.html', 'text/html; charset=utf-8');
        return;
    }

    if (req.url.startsWith('/uploads/')) {
        const filePath = path.join(__dirname, req.url);
        const ext = path.extname(filePath).toLowerCase();
        const contentType = mimeTypes[ext] || 'application/octet-stream';
        if (fs.existsSync(filePath)) {
            const stat = fs.statSync(filePath);
            res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': stat.size, 'Cache-Control': 'public, max-age=31536000' });
            fs.createReadStream(filePath).pipe(res);
        } else { sendJSON(res, 404, { error: 'File not found' }); }
        return;
    }

    if (req.url === '/api/upload' && req.method === 'POST') { handleFileUpload(req, res); return; }

    // ==================== API: РЕГИСТРАЦИЯ ====================
    if (req.url === '/api/register' && req.method === 'POST') {
        let body = ''; req.on('data', chunk => body += chunk); req.on('end', () => {
            try {
                const { username, password, name } = JSON.parse(body);
                if (!username || !password || !name) { sendJSON(res, 400, { error: 'Все поля обязательны' }); return; }
                if (!/^[a-zA-Z0-9_]+$/.test(username)) { sendJSON(res, 400, { error: 'Только буквы, цифры и _' }); return; }
                if (username.length < 3) { sendJSON(res, 400, { error: 'Минимум 3 символа' }); return; }
                if (password.length < 6) { sendJSON(res, 400, { error: 'Минимум 6 символов' }); return; }
                if (data.users[username]) { sendJSON(res, 400, { error: 'Username занят' }); return; }
                data.users[username] = { password, name, bio: '', avatar: '', phone: '', createdAt: Date.now(), lastSeen: Date.now(), isBot: false, verified: false };
                data.userSettings[username] = { theme: 'light', notifications: true, sounds: true, hideLastSeen: false };
                data.contacts[username] = {}; data.savedMessages[username] = []; data.notes[username] = []; data.folders[username] = [{ name: 'Все', chats: [] }];
                saveData();
                console.log('✅ Зарегистрирован:', username);
                sendJSON(res, 200, { success: true });
            } catch (e) { sendJSON(res, 400, { error: 'Неверный формат данных' }); }
        });
        return;
    }

    // ==================== API: ВХОД ====================
    if (req.url === '/api/login' && req.method === 'POST') {
        let body = ''; req.on('data', chunk => body += chunk); req.on('end', () => {
            try {
                const { username, password } = JSON.parse(body);
                const user = data.users[username];
                if (!user || user.password !== password) { sendJSON(res, 401, { error: 'Неверный логин или пароль' }); return; }
                sendJSON(res, 200, { success: true, name: user.name, bio: user.bio, avatar: user.avatar, verified: user.verified || false });
            } catch (e) { sendJSON(res, 400, { error: 'Неверный формат данных' }); }
        });
        return;
    }

    // ==================== API: ПОИСК ====================
    if (req.url.startsWith('/api/search') && req.method === 'GET') {
        try {
            const url = new URL(req.url, `http://localhost:${PORT}`);
            const query = (url.searchParams.get('q') || '').toLowerCase().trim();
            if (!query) { sendJSON(res, 200, []); return; }
            const results = Object.entries(data.users).filter(([u]) => u.toLowerCase().includes(query)).slice(0, 20).map(([u, user]) => ({ username: u, name: user.name, bio: user.bio || '', avatar: user.avatar || '', online: clients.has(u), verified: user.verified || false }));
            sendJSON(res, 200, results);
        } catch (e) { sendJSON(res, 200, []); }
        return;
    }

    // ==================== API: ПОИСК ПО СООБЩЕНИЯМ ====================
    if (req.url === '/api/search_messages' && req.method === 'POST') {
        let body = ''; req.on('data', chunk => body += chunk); req.on('end', () => {
            try {
                const { username, query, type } = JSON.parse(body);
                if (!username || !query) { sendJSON(res, 400, { error: 'Необходимы username и query' }); return; }
                const results = []; const sq = query.toLowerCase();
                Object.entries(data.messages).forEach(([chatId, msgs]) => {
                    if (chatId.includes(username)) msgs.forEach(msg => {
                        let found = false;
                        if (type === 'text') found = msg.text && msg.text.toLowerCase().includes(sq);
                        if (type === 'date') { const d = new Date(msg.timestamp || msg.time).toLocaleDateString('ru-RU'); if (d.includes(query)) found = true; }
                        if (type === 'file') found = msg.file && msg.file.toLowerCase().includes(sq);
                        if (type === 'link') found = msg.text && (msg.text.includes('http://') || msg.text.includes('https://'));
                        if (found) results.push({ id: msg.id, from: msg.from, text: msg.text || '', file: msg.file || null, timestamp: msg.timestamp || msg.time, chatId });
                    });
                });
                sendJSON(res, 200, results.slice(0, 50));
            } catch (e) { sendJSON(res, 400, { error: 'Ошибка' }); }
        });
        return;
    }

    sendJSON(res, 404, { error: 'Not found' });
});

// ==================== ВСПОМОГАТЕЛЬНЫЕ HTTP ====================
function serveFile(res, filePath, contentType) {
    try {
        const fullPath = path.join(__dirname, filePath);
        if (!fs.existsSync(fullPath)) { sendJSON(res, 404, { error: 'File not found' }); return; }
        const stat = fs.statSync(fullPath);
        res.writeHead(200, { 'Content-Type': contentType, 'Content-Length': stat.size, 'Cache-Control': 'public, max-age=3600' });
        fs.createReadStream(fullPath).pipe(res);
    } catch (e) { sendJSON(res, 500, { error: 'Server error' }); }
}

function sendJSON(res, code, data) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); }

function handleFileUpload(req, res) {
    const chunks = []; let totalSize = 0;
    req.on('data', chunk => { totalSize += chunk.length; if (totalSize > 100*1024*1024) { sendJSON(res, 413, { error: 'Файл слишком большой' }); req.destroy(); return; } chunks.push(chunk); });
    req.on('end', () => {
        try {
            const buffer = Buffer.concat(chunks); const ct = req.headers['content-type'] || '';
            if (!ct.includes('multipart/form-data')) { sendJSON(res, 400, { error: 'Ожидается multipart/form-data' }); return; }
            const boundaryMatch = ct.match(/boundary=(.+?)(;|$)/);
            if (!boundaryMatch) { sendJSON(res, 400, { error: 'Boundary не найден' }); return; }
            const boundary = boundaryMatch[1].replace(/"/g, ''); const parts = buffer.toString('binary').split('--' + boundary);
            for (let part of parts) {
                if (!part.includes('filename=')) continue;
                const he = part.indexOf('\r\n\r\n'); if (he === -1) continue;
                const header = part.substring(0, he); const contentStart = he + 4;
                let contentEnd = part.lastIndexOf('\r\n--'); if (contentEnd === -1) contentEnd = part.lastIndexOf('\r\n');
                if (contentEnd <= contentStart) contentEnd = part.length;
                const content = part.substring(contentStart, contentEnd);
                const fm = header.match(/filename="(.+?)"/);
                if (fm) { const fn = Date.now() + '_' + fm[1].replace(/[^a-zA-Z0-9._-]/g, '_'); fs.writeFileSync(path.join(uploadsDir, fn), Buffer.from(content, 'binary')); console.log('📎 Загружен:', fn); sendJSON(res, 200, { url: '/uploads/' + fn, fileName: fm[1] }); return; }
            }
            sendJSON(res, 400, { error: 'Файл не найден' });
        } catch (e) { sendJSON(res, 500, { error: 'Ошибка загрузки' }); }
    });
}

// ==================== WEBSOCKET ====================
server.on('upgrade', (req, socket) => {
    if (req.url !== '/ws') { socket.destroy(); return; }
    const key = req.headers['sec-websocket-key']; if (!key) { socket.destroy(); return; }
    const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + accept + '\r\n\r\n');
    let user = null;

    socket.on('data', (buf) => {
        const msg = decodeWS(buf, socket); if (!msg) return;
        try {
            const d = JSON.parse(msg);
            console.log('📩', d.type, d.username || d.to || '');

            // ========== РЕГИСТРАЦИЯ ==========
            if (d.type === 'register') {
                if (!d.username || !d.password || !d.name) { sendWS(socket, { type: 'error', text: 'Все поля обязательны' }); return; }
                if (data.users[d.username]) { sendWS(socket, { type: 'error', text: 'Username занят' }); return; }
                data.users[d.username] = { password: d.password, name: d.name, bio: '', avatar: '', createdAt: Date.now(), lastSeen: Date.now(), verified: false };
                data.userSettings[d.username] = { theme: 'light', notifications: true, sounds: true, hideLastSeen: false };
                data.contacts[d.username] = {}; data.savedMessages[d.username] = []; data.notes[d.username] = []; data.folders[d.username] = [{ name: 'Все', chats: [] }];
                saveData();
                user = d.username; clients.set(user, socket);
                sendWS(socket, { type: 'ok', username: user, name: d.name, online: Array.from(clients.keys()), settings: data.userSettings[user], verified: false });
                broadcast({ type: 'online', username: user }, user);
                console.log('✅ Зарегистрирован:', user);
            }

            // ========== ВХОД ==========
            if (d.type === 'login') {
                const u = data.users[d.username];
                if (u && u.password === d.password) {
                    user = d.username; clients.set(user, socket); data.users[user].lastSeen = Date.now(); saveData();
                    const groups = Object.entries(data.groups).filter(([_, g]) => g.members?.[user]).map(([id, g]) => ({ id, name: g.name, username: g.username, members: Object.keys(g.members).length, role: g.members[user], verified: g.verified || false }));
                    const channels = Object.entries(data.channels).filter(([_, c]) => c.subscribers?.[user]).map(([id, c]) => ({ id, name: c.name, username: c.username, subscribers: Object.keys(c.subscribers).length, verified: c.verified || false }));
                    sendWS(socket, { type: 'ok', username: user, name: u.name, bio: u.bio, avatar: u.avatar, online: Array.from(clients.keys()), groups, channels, settings: data.userSettings[user] || {}, contacts: data.contacts[user] || {}, folders: data.folders[user] || [], notes: data.notes[user] || [], savedMessages: data.savedMessages[user] || [], verified: u.verified || false });
                    broadcast({ type: 'online', username: user }, user);
                    console.log('✅ Вошел:', user);
                } else sendWS(socket, { type: 'error', text: 'Неверный логин или пароль' });
            }

            // ========== СООБЩЕНИЕ ==========
            if (d.type === 'msg' && user) {
                const md = { id: Date.now().toString(36) + Math.random().toString(36).substr(2, 9), from: user, text: d.text || '', file: d.file || null, viewOnce: d.viewOnce || false, replyTo: d.replyTo || null, mentions: d.mentions || [], time: Date.now(), reactions: {}, edited: false, views: [] };
                let chatId;
                if (d.groupId) {
                    chatId = 'group_' + d.groupId; const g = data.groups[d.groupId];
                    if (g?.members?.[user] && !g.banned?.[user]) {
                        if (!data.messages[chatId]) data.messages[chatId] = []; data.messages[chatId].push(md); saveData();
                        Object.keys(g.members).forEach(m => { const s = clients.get(m); if (s) sendWS(s, { type: 'msg', chatId, message: md, groupId: d.groupId }); });
                    }
                } else if (d.channelId) {
                    chatId = 'channel_' + d.channelId; const c = data.channels[d.channelId];
                    if (c?.owner === user) {
                        if (!data.messages[chatId]) data.messages[chatId] = []; data.messages[chatId].push(md); saveData();
                        Object.keys(c.subscribers || {}).forEach(s => { const sock = clients.get(s); if (sock) sendWS(sock, { type: 'msg', chatId, message: md, channelId: d.channelId }); });
                    }
                } else if (d.to) {
                    chatId = [user, d.to].sort().join('_');
                    if (!data.messages[chatId]) data.messages[chatId] = []; data.messages[chatId].push(md); saveData();
                    const t = clients.get(d.to); if (t) sendWS(t, { type: 'msg', chatId, message: md });
                    sendWS(socket, { type: 'sent', chatId, message: md });
                    if (!md.views.includes(user)) md.views.push(user);
                }
            }

            // ========== ПРОСМОТР ==========
            if (d.type === 'view_message' && user) {
                const cid = d.groupId ? 'group_' + d.groupId : d.channelId ? 'channel_' + d.channelId : [user, d.chatWith].sort().join('_');
                const msgs = data.messages[cid];
                if (msgs) { const m = msgs.find(x => x.id === d.messageId); if (m && !m.views.includes(user)) { m.views.push(user); saveData(); } }
            }

            // ========== ИСТОРИЯ ==========
            if (d.type === 'history' && user) {
                let cid;
                if (d.groupId) cid = 'group_' + d.groupId;
                else if (d.channelId) cid = 'channel_' + d.channelId;
                else if (d.with) cid = [user, d.with].sort().join('_');
                if (cid) {
                    const msgs = data.messages[cid] || [];
                    msgs.forEach(m => { if (!m.views.includes(user)) m.views.push(user); });
                    saveData();
                    sendWS(socket, { type: 'history', chatId: cid, messages: msgs, pinned: data.pinnedMessages[cid] || [] });
                }
            }

            // ========== ДРУЗЬЯ ==========
            if (d.type === 'friend' && user) { const ts = clients.get(d.username); if (ts) sendWS(ts, { type: 'friend', username: user }); sendWS(socket, { type: 'friend', username: d.username }); }

            // ========== ГРУППЫ ==========
            if (d.type === 'create_group' && user) {
                const id = Date.now().toString(); const code = generateCode();
                if (d.username && Object.values(data.groups).some(g => g.username === d.username)) { sendWS(socket, { type: 'error', text: 'Username группы занят' }); return; }
                data.groups[id] = { id, name: d.name || 'Группа', username: d.username || '', description: d.description || '', owner: user, members: { [user]: 'owner' }, inviteCode: code, verified: false, createdAt: Date.now() };
                data.inviteLinks[code] = id; saveData();
                sendWS(socket, { type: 'group_created', group: { id, name: data.groups[id].name, username: d.username, members: 1, role: 'owner', verified: false } });
            }

            // ========== КАНАЛЫ ==========
            if (d.type === 'create_channel' && user) {
                const id = Date.now().toString();
                if (d.username && Object.values(data.channels).some(c => c.username === d.username)) { sendWS(socket, { type: 'error', text: 'Username канала занят' }); return; }
                data.channels[id] = { id, name: d.name || 'Канал', username: d.username || '', description: d.description || '', owner: user, subscribers: { [user]: true }, verified: false, createdAt: Date.now() };
                saveData();
                sendWS(socket, { type: 'channel_created', channel: { id, name: data.channels[id].name, username: d.username, subscribers: 1, verified: false } });
            }

            // ========== ВСТУПИТЬ ==========
            if (d.type === 'join_invite' && user) { const gid = data.inviteLinks[d.code]; if (gid && data.groups[gid]) { const g = data.groups[gid]; g.members[user] = 'member'; saveData(); sendWS(socket, { type: 'group_joined', group: { id: g.id, name: g.name, members: Object.keys(g.members).length } }); } else sendWS(socket, { type: 'error', text: 'Неверный код' }); }

            // ========== ПРОФИЛЬ ==========
            if (d.type === 'update_profile' && user) { const u = data.users[user]; if (d.name) u.name = d.name; u.bio = d.bio || ''; u.avatar = d.avatar || ''; if (d.username && d.username !== user) { if (data.users[d.username]) { sendWS(socket, { type: 'error', text: 'Username занят' }); return; } data.users[d.username] = u; delete data.users[user]; clients.delete(user); clients.set(d.username, socket); Object.keys(data.messages).forEach(cid => data.messages[cid].forEach(m => { if (m.from === user) m.from = d.username; })); user = d.username; } saveData(); sendWS(socket, { type: 'profile_updated', name: u.name, username: user, bio: u.bio, avatar: u.avatar, verified: u.verified || false }); }

            // ========== ВЕРИФИКАЦИЯ ==========
            if (d.type === 'request_verification' && user) {
                data.users[user].verified = true;
                Object.keys(data.groups).forEach(gid => { if (data.groups[gid].owner === user) data.groups[gid].verified = true; });
                Object.keys(data.channels).forEach(cid => { if (data.channels[cid].owner === user) data.channels[cid].verified = true; });
                saveData();
                sendWS(socket, { type: 'verified' });
                broadcast({ type: 'profile_updated', name: data.users[user].name, username: user, bio: data.users[user].bio, avatar: data.users[user].avatar, verified: true }, user);
            }

            // ========== НАСТРОЙКИ ==========
            if (d.type === 'settings' && user) { Object.assign(data.userSettings[user], d.data || {}); saveData(); sendWS(socket, { type: 'settings_updated', settings: data.userSettings[user] }); }

            // ========== УДАЛЕНИЕ ==========
            if (d.type === 'delete' && user) { const cid = d.groupId ? 'group_' + d.groupId : d.channelId ? 'channel_' + d.channelId : [user, d.chatWith].sort().join('_'); if (data.messages[cid]) { const mi = data.messages[cid].findIndex(m => m.id === d.messageId); if (mi > -1 && d.forAll && data.messages[cid][mi].from === user) { data.messages[cid][mi].deleted = true; data.messages[cid][mi].text = '🗑️ Сообщение удалено'; } saveData(); } }

            // ========== РЕАКЦИЯ ==========
            if (d.type === 'react' && user) { const cid = d.groupId ? 'group_' + d.groupId : d.channelId ? 'channel_' + d.channelId : [user, d.chatWith].sort().join('_'); if (data.messages[cid]) { const m = data.messages[cid].find(x => x.id === d.messageId); if (m) { if (!m.reactions) m.reactions = {}; if (!m.reactions[d.emoji]) m.reactions[d.emoji] = []; const idx = m.reactions[d.emoji].indexOf(user); idx > -1 ? m.reactions[d.emoji].splice(idx, 1) : m.reactions[d.emoji].push(user); saveData(); } } }

            // ========== ЗАКРЕПЛЕНИЕ ==========
            if (d.type === 'pin' && user) { const cid = d.groupId ? 'group_' + d.groupId : d.channelId ? 'channel_' + d.channelId : [user, d.chatWith].sort().join('_'); if (!data.pinnedMessages[cid]) data.pinnedMessages[cid] = []; if (d.unpin) data.pinnedMessages[cid] = []; else { const m = data.messages[cid]?.find(x => x.id === d.messageId); if (m) data.pinnedMessages[cid] = [{ ...m, pinnedBy: user, pinnedAt: Date.now() }]; } saveData(); }

            // ========== ИЗБРАННОЕ ==========
            if (d.type === 'save_message' && user) { if (!data.savedMessages[user]) data.savedMessages[user] = []; data.savedMessages[user].push({ ...d.message, savedAt: Date.now() }); saveData(); sendWS(socket, { type: 'message_saved' }); }

            // ========== ПЕРЕСЫЛКА ==========
            if (d.type === 'forward_message' && user && d.to) { const fwd = { ...d.message, from: user, forwardFrom: d.message.from, forwardDate: d.message.time, time: Date.now() }; const cid = [user, d.to].sort().join('_'); if (!data.messages[cid]) data.messages[cid] = []; data.messages[cid].push(fwd); saveData(); const t = clients.get(d.to); if (t) sendWS(t, { type: 'msg', chatId: cid, message: fwd }); sendWS(socket, { type: 'sent', chatId: cid, message: fwd }); }

            // ========== ИСТОРИИ ==========
            if (d.type === 'create_story' && user) { if (!data.stories[user]) data.stories[user] = []; data.stories[user].push({ id: Date.now().toString(), user, url: d.url, type: d.storyType || 'image', timestamp: Date.now() }); data.stories[user] = data.stories[user].filter(s => Date.now() - s.timestamp < 86400000); saveData(); sendWS(socket, { type: 'story_created', story: data.stories[user].slice(-1)[0] }); }
            if (d.type === 'get_stories' && user) { const all = {}; Object.entries(data.stories).forEach(([u, ss]) => { const a = ss.filter(s => Date.now() - s.timestamp < 86400000); if (a.length) all[u] = a; }); sendWS(socket, { type: 'stories_list', stories: all }); }

            // ========== ПЕЧАТАЕТ ==========
            if (d.type === 'typing' && user) { const t = clients.get(d.to); if (t) sendWS(t, { type: 'typing', from: user, typing: d.typing }); }

            if (d.type === 'ping') sendWS(socket, { type: 'pong' });

        } catch (e) { console.error('❌', e.message); }
    });

    socket.on('close', () => { if (user) { clients.delete(user); if (data.users[user]) data.users[user].lastSeen = Date.now(); saveData(); broadcast({ type: 'offline', username: user }, user); } });
});

// ==================== WEBSOCKET УТИЛИТЫ ====================
function decodeWS(buf, socket) {
    if (buf.length < 2) return null;
    const op = buf[0] & 0x0F; if (op === 0x8) return null;
    if (op === 0x9) { const pong = Buffer.alloc(2); pong[0] = 0x8A; pong[1] = 0x00; try { socket.write(pong); } catch (e) {} return null; }
    let len = buf[1] & 0x7F, off = 2;
    if (len === 126) { len = buf.readUInt16BE(2); off = 4; } else if (len === 127) { off = 10; }
    const mask = buf.slice(off, off + 4); off += 4;
    const payload = Buffer.alloc(len); buf.copy(payload, 0, off, off + len);
    for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i % 4];
    return payload.toString('utf8');
}

function sendWS(socket, data) {
    try {
        const json = JSON.stringify(data); const payload = Buffer.from(json, 'utf8'); const len = payload.length;
        let frame;
        if (len < 126) { frame = Buffer.alloc(2 + len); frame[0] = 0x81; frame[1] = len; payload.copy(frame, 2); }
        else if (len < 65536) { frame = Buffer.alloc(4 + len); frame[0] = 0x81; frame[1] = 126; frame.writeUInt16BE(len, 2); payload.copy(frame, 4); }
        else { frame = Buffer.alloc(10 + len); frame[0] = 0x81; frame[1] = 127; frame.writeBigUInt64BE(BigInt(len), 2); payload.copy(frame, 10); }
        if (socket.writable) socket.write(frame);
    } catch (e) {}
}

function broadcast(data, exclude) { clients.forEach((s, u) => { if (u !== exclude) sendWS(s, data); }); }
function generateCode() { const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'; let code = ''; for (let i = 0; i < 8; i++) code += chars[Math.floor(Math.random() * chars.length)]; return code; }

// ==================== ЗАПУСК ====================
server.listen(PORT, '0.0.0.0', () => {
    console.log('═'.repeat(60));
    console.log('🚀 n.me СЕРВЕР С КАНАЛАМИ И ВЕРИФИКАЦИЕЙ!');
    console.log('═'.repeat(60));
    console.log('📡 http://localhost:' + PORT);
    console.log('✅ Регистрация • 💬 Чаты • 👥 Группы • 📢 Каналы');
    console.log('🔍 Поиск • ✓ Верификация • 📸 Файлы • 🎤 Голос');
    console.log('📌 Закреп • ↩️ Ответы • 🗑️ Удаление • 💾 Избранное');
    console.log('👤 Профили • 🌓 Темы • 📂 Папки • 📱 Истории');
    console.log('═'.repeat(60));
});

process.on('SIGINT', () => { console.log('\n👋 Сохраняю...'); saveData(); process.exit(0); });