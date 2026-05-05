// ====== КОНФИГУРАЦИЯ ======
const API_URL = 'http://localhost:3000';
let socket = null;
let currentUser = null;
let currentChat = null;
let chats = [];
let allUsers = [];
let selectedMembers = [];
let replyMessageId = null;
let editingMessageId = null;
let typingTimer = null;
let contextMessageId = null;
let currentCall = null;
let peerConnection = null;
let localStream = null;
let gifts = [];
let stickers = [];

// ====== ИНИЦИАЛИЗАЦИЯ ======
document.addEventListener('DOMContentLoaded', () => {
    setTimeout(() => {
        const token = localStorage.getItem('talkgram_token');
        if (token) {
            loadUser(token);
        } else {
            showScreen('auth-screen');
        }
    }, 2000);
});

// ====== НАВИГАЦИЯ ======
function showScreen(screenId) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.getElementById(screenId).classList.add('active');
}

// ====== АВТОРИЗАЦИЯ ======
function switchAuthTab(tab) {
    document.querySelectorAll('.auth-tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.auth-form').forEach(f => f.classList.remove('active'));
    event.target.classList.add('active');
    document.getElementById(tab === 'login' ? 'login-form' : 'register-form').classList.add('active');
}

document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const phone = document.getElementById('login-phone').value;
    const password = document.getElementById('login-password').value;
    try {
        const res = await fetch(`${API_URL}/api/auth/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone, password })
        });
        const data = await res.json();
        if (data.token) {
            localStorage.setItem('talkgram_token', data.token);
            loadUser(data.token);
        } else {
            showToast(data.error || 'Ошибка входа');
        }
    } catch (err) {
        showToast('Ошибка соединения с сервером');
    }
});

document.getElementById('register-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const phone = document.getElementById('reg-phone').value;
    const firstName = document.getElementById('reg-firstname').value;
    const lastName = document.getElementById('reg-lastname').value;
    const password = document.getElementById('reg-password').value;
    const password2 = document.getElementById('reg-password2').value;
    if (password !== password2) {
        showToast('Пароли не совпадают');
        return;
    }
    try {
        const res = await fetch(`${API_URL}/api/auth/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ phone, firstName, lastName, password })
        });
        const data = await res.json();
        if (data.token) {
            localStorage.setItem('talkgram_token', data.token);
            loadUser(data.token);
        } else {
            showToast(data.error || 'Ошибка регистрации');
        }
    } catch (err) {
        showToast('Ошибка соединения с сервером');
    }
});

// ====== ЗАГРУЗКА ПОЛЬЗОВАТЕЛЯ ======
async function loadUser(token) {
    try {
        const res = await fetch(`${API_URL}/api/auth/me`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await res.json();
        if (data.id) {
            currentUser = data;
            initSocket(token);
            showScreen('main-screen');
            updateMenuProfile();
            loadChats();
            loadGiftsAndStickers();
        } else {
            localStorage.removeItem('talkgram_token');
            showScreen('auth-screen');
        }
    } catch (err) {
        localStorage.removeItem('talkgram_token');
        showScreen('auth-screen');
    }
}

function updateMenuProfile() {
    document.getElementById('menu-avatar').src = currentUser.avatar;
    document.getElementById('menu-name').textContent = `${currentUser.firstName} ${currentUser.lastName}`;
    document.getElementById('menu-phone').textContent = currentUser.phone;
}

// ====== SOCKET.IO ======
function initSocket(token) {
    socket = io(API_URL);
    socket.on('connect', () => {
        socket.emit('auth', token);
    });
    socket.on('authSuccess', () => {
        console.log('Авторизован в сокете');
    });
    socket.on('newMessage', (message) => {
        if (currentChat && currentChat.id === message.chatId) {
            appendMessage(message);
            scrollToBottom();
        }
        updateChatList();
        if (message.senderId !== currentUser.id) {
            playNotificationSound();
        }
    });
    socket.on('messageEdited', (data) => {
        if (currentChat) {
            const msgEl = document.querySelector(`[data-message-id="${data.messageId}"]`);
            if (msgEl) {
                const textEl = msgEl.querySelector('.message-text');
                if (textEl) textEl.textContent = data.text;
                const editedEl = msgEl.querySelector('.message-edited');
                if (!editedEl) {
                    const footer = msgEl.querySelector('.message-footer');
                    if (footer) {
                        footer.insertAdjacentHTML('afterbegin', '<span class="message-edited">изменено</span>');
                    }
                }
            }
        }
    });
    socket.on('messageDeleted', (data) => {
        const msgEl = document.querySelector(`[data-message-id="${data.messageId}"]`);
        if (msgEl) msgEl.remove();
    });
    socket.on('reactionAdded', (data) => {
        if (currentChat) {
            const msgEl = document.querySelector(`[data-message-id="${data.messageId}"]`);
            if (msgEl) {
                renderReactions(msgEl, data.reactions);
            }
        }
    });
    socket.on('chatUpdated', () => {
        loadChats();
    });
    socket.on('userTyping', (data) => {
        if (currentChat) {
            showTyping(data.nickname);
        }
    });
    socket.on('userStoppedTyping', () => {
        hideTyping();
    });
    socket.on('userOnline', () => {
        loadChats();
    });
    socket.on('userOffline', () => {
        loadChats();
    });
    socket.on('onlineList', (list) => {
        console.log('Онлайн:', list);
    });
    socket.on('incomingCall', (data) => {
        showIncomingCall(data);
    });
    socket.on('callAccepted', (data) => {
        handleCallAccepted(data);
    });
    socket.on('iceCandidate', (data) => {
        if (peerConnection) {
            peerConnection.addIceCandidate(new RTCIceCandidate(data.candidate));
        }
    });
    socket.on('callEnded', () => {
        endCallCleanup();
    });
    socket.on('error', (data) => {
        showToast(data.message);
    });
}

// ====== ЧАТЫ ======
async function loadChats() {
    const token = localStorage.getItem('talkgram_token');
    try {
        const res = await fetch(`${API_URL}/api/chats`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        chats = await res.json();
        renderChatList();
    } catch (err) {
        console.error('Ошибка загрузки чатов:', err);
    }
}

function renderChatList() {
    const list = document.getElementById('chat-list');
    list.innerHTML = '';
    if (chats.length === 0) {
        list.innerHTML = `<div style="text-align:center;padding:40px 20px;color:var(--tg-text-secondary)"><i class="fas fa-comment-slash" style="font-size:48px;margin-bottom:16px;display:block"></i><p>У вас пока нет чатов</p><p style="font-size:13px;margin-top:8px">Нажмите + чтобы начать общение</p></div>`;
        return;
    }
    chats.forEach(chat => {
        const item = document.createElement('div');
        item.className = `chat-item ${currentChat?.id === chat.id ? 'active' : ''} ${chat.muted ? 'muted' : ''}`;
        item.onclick = () => openChat(chat);
        const lastMsg = chat.lastMessage;
        const time = lastMsg ? formatTime(lastMsg.timestamp) : '';
        let msgText = 'Нет сообщений';
        let senderPrefix = '';
        if (lastMsg) {
            if (lastMsg.type === 'gift') {
                msgText = '🎁 Подарок';
            } else if (lastMsg.type === 'sticker') {
                msgText = '🎭 Стикер';
            } else if (lastMsg.type === 'media') {
                msgText = '📷 Фото';
            } else {
                if (chat.type !== 'private' && lastMsg.senderId !== currentUser.id) {
                    senderPrefix = `${lastMsg.senderName.split(' ')[0]}: `;
                }
                msgText = lastMsg.text;
            }
        }
        item.innerHTML = `
            <div class="chat-avatar">
                <img src="${chat.avatar}" alt="" onerror="this.src='https://api.dicebear.com/7.x/avataaars/svg?seed=${chat.id}'">
                ${chat.type === 'private' && isUserOnline(chat.id) ? '<div class="online-badge"></div>' : ''}
            </div>
            <div class="chat-info">
                <div class="chat-name-row">
                    <div class="chat-name">${escapeHtml(chat.name)} ${chat.pinned ? '<i class="fas fa-thumbtack pin-icon"></i>' : ''}</div>
                    <div class="chat-meta">
                        ${chat.muted ? '<i class="fas fa-bell-slash" style="font-size:11px;color:var(--tg-text-secondary)"></i>' : ''}
                        <span class="chat-time">${time}</span>
                    </div>
                </div>
                <div class="chat-last-msg">
                    ${chat.type === 'channel' ? '<span style="color:var(--tg-primary)">📢</span> ' : ''}
                    <span class="sender-name">${escapeHtml(senderPrefix)}</span>${escapeHtml(msgText)}
                </div>
            </div>
            ${chat.unreadCount > 0 ? `<div class="unread-count">${chat.unreadCount}</div>` : ''}
        `;
        list.appendChild(item);
    });
}

function isUserOnline(chatId) {
    return false;
}

function globalSearch() {
    const query = document.getElementById('global-search').value.toLowerCase();
    const items = document.querySelectorAll('.chat-item');
    items.forEach(item => {
        const name = item.querySelector('.chat-name').textContent.toLowerCase();
        item.style.display = name.includes(query) ? 'flex' : 'none';
    });
}

async function openChat(chat) {
    currentChat = chat;
    replyMessageId = null;
    editingMessageId = null;
    renderChatList();
    const token = localStorage.getItem('talkgram_token');
    try {
        const res = await fetch(`${API_URL}/api/chats/${chat.id}/messages`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        const data = await res.json();
        socket.emit('joinChat', chat.id);
        renderChatArea(chat, data.messages);
    } catch (err) {
        showToast('Ошибка загрузки сообщений');
    }
}

function renderChatArea(chat, messages) {
    const area = document.getElementById('chat-area');
    const isChannel = chat.type === 'channel';
    const canWrite = !isChannel || (chat.adminIds && chat.adminIds.includes(currentUser.id));
    let headerActions = `
        <button class="header-btn" onclick="startCall('audio')"><i class="fas fa-phone"></i></button>
        <button class="header-btn" onclick="startCall('video')"><i class="fas fa-video"></i></button>
        <button class="header-btn" onclick="toggleChatMenu()"><i class="fas fa-ellipsis-v"></i></button>
    `;
    if (isChannel) {
        headerActions = `<button class="header-btn" onclick="toggleChatMenu()"><i class="fas fa-ellipsis-v"></i></button>`;
    }
    area.innerHTML = `
        <div class="chat-header">
            <button class="header-btn" onclick="backToList()"><i class="fas fa-arrow-left"></i></button>
            <div class="chat-header-avatar">
                <img src="${chat.avatar}" alt="" onerror="this.src='https://api.dicebear.com/7.x/avataaars/svg?seed=${chat.id}'">
            </div>
            <div class="chat-header-info">
                <h3>${escapeHtml(chat.name)}</h3>
                <span>${getChatSubtitle(chat)}</span>
            </div>
            <div class="chat-header-actions">
                ${headerActions}
            </div>
        </div>
        <div class="messages-container" id="messages-container">
            ${messages.length === 0 ? `<div style="text-align:center;padding:40px;color:var(--tg-text-secondary)"><p>Нет сообщений</p><p style="font-size:13px;margin-top:8px">Напишите первое сообщение!</p></div>` : messages.map(m => createMessageHTML(m)).join('')}
        </div>
        <div id="typing-container"></div>
        ${canWrite ? `
            <div class="chat-input-area">
                <div class="input-actions">
                    <button class="input-btn" onclick="openGifts()"><i class="fas fa-gift"></i></button>
                    <button class="input-btn" onclick="openStickers()"><i class="fas fa-smile"></i></button>
                    <button class="input-btn" onclick="openFilePicker()"><i class="fas fa-paperclip"></i></button>
                </div>
                <div class="message-input-wrapper">
                    <div id="reply-preview" style="display:none" class="reply-preview">
                        <span class="reply-preview-text" id="reply-text"></span>
                        <button class="reply-preview-close" onclick="cancelReply()"><i class="fas fa-times"></i></button>
                    </div>
                    <input type="text" id="message-input" placeholder="Сообщение" 
                        onkeypress="handleMessageKey(event)" 
                        oninput="handleTyping()"
                        onpaste="handlePaste(event)">
                </div>
                <button class="send-btn" onclick="sendMessage()"><i class="fas fa-paper-plane"></i></button>
            </div>
        ` : '<div class="chat-input-area" style="justify-content:center;padding:16px;color:var(--tg-text-secondary);font-size:14px">Только администратор может писать в канал</div>'}
    `;
    scrollToBottom();
    if (canWrite) {
        document.getElementById('message-input')?.focus();
    }
}

function getChatSubtitle(chat) {
    if (chat.type === 'private') {
        return 'онлайн';
    } else if (chat.type === 'group') {
        return `${chat.members} участников`;
    } else if (chat.type === 'channel') {
        return `${chat.members || 0} подписчиков`;
    }
    return '';
}

function createMessageHTML(message) {
    const isOwn = message.senderId === currentUser.id;
    const time = formatTime(message.timestamp);
    const isEdited = message.edited ? '<span class="message-edited">изменено</span>' : '';
    let content = '';
    if (message.replyTo) {
        const replyMsg = currentChat.messages?.find(m => m.id === message.replyTo);
        if (replyMsg) {
            content += `<div class="message reply-to"><div style="font-weight:500;font-size:12px;margin-bottom:2px">${escapeHtml(replyMsg.senderName)}</div><div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(replyMsg.text)}</div></div>`;
        }
    }
    if (message.type === 'gift') {
        const gift = gifts.find(g => g.id === message.giftId);
        content += `<div class="message-gift">${gift ? gift.emoji : '🎁'}</div>`;
    } else if (message.type === 'sticker') {
        const sticker = stickers.find(s => s.id === message.stickerId);
        content += `<div class="message-sticker">${sticker ? sticker.emoji : '😀'}</div>`;
    } else if (message.type === 'media' && message.mediaUrl) {
        content += `<div class="message-media"><img src="${message.mediaUrl}" alt="" loading="lazy"></div>`;
    }
    if (message.text && message.type !== 'gift' && message.type !== 'sticker') {
        content += `<div class="message-text">${escapeHtml(message.text)}</div>`;
    }
    const reactionsHtml = message.reactions && message.reactions.length > 0
        ? `<div class="message-reactions">${message.reactions.map(r =>
            `<span class="reaction ${r.userId === currentUser.id ? 'active' : ''}" onclick="addReaction('${message.id}', '${r.emoji}')">${r.emoji}</span>`
        ).join('')}</div>`
        : '';
    return `
        <div class="message ${isOwn ? 'own' : 'other'}" data-message-id="${message.id}" oncontextmenu="showMessageMenu(event, '${message.id}')">
            ${!isOwn && currentChat.type !== 'private' ? `<div class="message-sender">${escapeHtml(message.senderName)}</div>` : ''}
            ${content}
            ${reactionsHtml}
            <div class="message-footer">
                ${isEdited}
                <span class="message-time">${time}</span>
                ${isOwn ? `<span class="message-status ${message.readBy && message.readBy.length > 1 ? 'read' : ''}"><i class="fas fa-check${message.readBy && message.readBy.length > 1 ? '-double' : ''}"></i></span>` : ''}
            </div>
        </div>
    `;
}

function appendMessage(message) {
    const container = document.getElementById('messages-container');
    if (container) {
        const emptyMsg = container.querySelector('div[style*="Нет сообщений"]');
        if (emptyMsg) emptyMsg.remove();
        container.insertAdjacentHTML('beforeend', createMessageHTML(message));
        scrollToBottom();
    }
}

function scrollToBottom() {
    const container = document.getElementById('messages-container');
    if (container) {
        container.scrollTop = container.scrollHeight;
    }
}

function handleMessageKey(e) {
    if (e.key === 'Enter') sendMessage();
}

function handleTyping() {
    if (!currentChat) return;
    clearTimeout(typingTimer);
    socket.emit('typing', { chatId: currentChat.id });
    typingTimer = setTimeout(() => {
        socket.emit('stopTyping', { chatId: currentChat.id });
    }, 3000);
}

function sendMessage() {
    const input = document.getElementById('message-input');
    const text = input.value.trim();
    if (!text || !currentChat) return;
    if (editingMessageId) {
        socket.emit('editMessage', {
            chatId: currentChat.id,
            messageId: editingMessageId,
            text
        });
        editingMessageId = null;
        input.placeholder = 'Сообщение';
    } else {
        socket.emit('sendMessage', {
            chatId: currentChat.id,
            text,
            replyTo: replyMessageId,
            type: 'text'
        });
    }
    input.value = '';
    cancelReply();
    hideTyping();
}

function sendGift(giftId) {
    if (!currentChat) return;
    socket.emit('sendMessage', {
        chatId: currentChat.id,
        text: '',
        type: 'gift',
        giftId
    });
    closeModal('gifts-modal');
}

function sendSticker(stickerId) {
    if (!currentChat) return;
    socket.emit('sendMessage', {
        chatId: currentChat.id,
        text: '',
        type: 'sticker',
        stickerId
    });
    closeModal('stickers-modal');
}

function addReaction(messageId, emoji) {
    if (!currentChat) return;
    socket.emit('addReaction', {
        chatId: currentChat.id,
        messageId,
        emoji
    });
}

function renderReactions(msgEl, reactions) {
    let reactionsContainer = msgEl.querySelector('.message-reactions');
    if (!reactionsContainer) {
        msgEl.insertAdjacentHTML('beforeend', '<div class="message-reactions"></div>');
        reactionsContainer = msgEl.querySelector('.message-reactions');
    }
    reactionsContainer.innerHTML = reactions.map(r =>
        `<span class="reaction ${r.userId === currentUser.id ? 'active' : ''}" onclick="addReaction('${msgEl.dataset.messageId}', '${r.emoji}')">${r.emoji}</span>`
    ).join('');
}

function showTyping(nickname) {
    const container = document.getElementById('typing-container');
    if (container) {
        container.innerHTML = `<div class="typing-indicator"><div class="typing-dots"><div></div><div></div><div></div></div><span>${nickname} печатает...</span></div>`;
    }
}

function hideTyping() {
    const container = document.getElementById('typing-container');
    if (container) container.innerHTML = '';
}

// ====== КОНТЕКСТНОЕ МЕНЮ ======
function showMessageMenu(event, messageId) {
    event.preventDefault();
    contextMessageId = messageId;
    const menu = document.getElementById('message-menu');
    menu.style.left = event.clientX + 'px';
    menu.style.top = event.clientY + 'px';
    menu.classList.add('active');
}

document.addEventListener('click', () => {
    document.getElementById('message-menu').classList.remove('active');
});

function replyToMessage() {
    const msg = currentChat.messages?.find(m => m.id === contextMessageId);
    if (msg) {
        replyMessageId = contextMessageId;
        const preview = document.getElementById('reply-preview');
        const text = document.getElementById('reply-text');
        preview.style.display = 'flex';
        text.textContent = `${msg.senderName}: ${msg.text}`;
        document.getElementById('message-input').focus();
    }
}

function cancelReply() {
    replyMessageId = null;
    const preview = document.getElementById('reply-preview');
    if (preview) preview.style.display = 'none';
}

function editMessage() {
    const msg = currentChat.messages?.find(m => m.id === contextMessageId);
    if (msg && msg.senderId === currentUser.id) {
        editingMessageId = contextMessageId;
        const input = document.getElementById('message-input');
        input.value = msg.text;
        input.placeholder = 'Изменить сообщение...';
        input.focus();
    }
}

function copyMessage() {
    const msg = currentChat.messages?.find(m => m.id === contextMessageId);
    if (msg) {
        navigator.clipboard.writeText(msg.text).then(() => {
            showToast('Скопировано');
        });
    }
}

function forwardMessage() {
    showToast('Пересылка...');
}

function deleteMessage() {
    const msg = currentChat.messages?.find(m => m.id === contextMessageId);
    if (msg && msg.senderId === currentUser.id) {
        socket.emit('deleteMessage', {
            chatId: currentChat.id,
            messageId: contextMessageId
        });
    }
}

// ====== МЕНЮ ======
function toggleMenu() {
    document.getElementById('menu-overlay').classList.toggle('active');
}

function closeMenu() {
    document.getElementById('menu-overlay').classList.remove('active');
}

// ====== ПРОФИЛЬ ======
function openProfile() {
    closeMenu();
    document.getElementById('profile-avatar').src = currentUser.avatar;
    document.getElementById('profile-firstname').value = currentUser.firstName;
    document.getElementById('profile-lastname').value = currentUser.lastName || '';
    document.getElementById('profile-username').value = currentUser.username || '';
    document.getElementById('profile-bio').value = currentUser.bio || '';
    document.getElementById('profile-phone').value = currentUser.phone;
    openModal('profile-modal');
}

async function saveProfile() {
    const token = localStorage.getItem('talkgram_token');
    const firstName = document.getElementById('profile-firstname').value;
    const lastName = document.getElementById('profile-lastname').value;
    const bio = document.getElementById('profile-bio').value;
    try {
        const res = await fetch(`${API_URL}/api/users/profile`, {
            method: 'PUT',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ firstName, lastName, bio })
        });
        const data = await res.json();
        currentUser = { ...currentUser, ...data };
        updateMenuProfile();
        closeModal('profile-modal');
        showToast('Профиль обновлён');
    } catch (err) {
        showToast('Ошибка сохранения');
    }
}

function changeAvatar() {
    const seeds = ['Felix', 'Aneka', 'Zack', 'Molly', 'Bella', 'Leo', 'Luna', 'Max', 'Alex', 'Emma'];
    const randomSeed = seeds[Math.floor(Math.random() * seeds.length)];
    const newAvatar = `https://api.dicebear.com/7.x/avataaars/svg?seed=${randomSeed}_${Date.now()}`;
    document.getElementById('profile-avatar').src = newAvatar;
    currentUser.avatar = newAvatar;
}

// ====== НОВЫЙ ЧАТ ======
function openNewChat() {
    closeMenu();
    loadUsersForNewChat();
    openModal('newchat-modal');
}

async function loadUsersForNewChat() {
    const token = localStorage.getItem('talkgram_token');
    try {
        const res = await fetch(`${API_URL}/api/users`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        allUsers = await res.json();
        renderUsersList(allUsers, 'newchat-users', startPrivateChat);
    } catch (err) {
        showToast('Ошибка загрузки контактов');
    }
}

function searchNewChat() {
    const query = document.getElementById('newchat-search').value.toLowerCase();
    const filtered = allUsers.filter(u =>
        u.firstName.toLowerCase().includes(query) ||
        u.lastName.toLowerCase().includes(query) ||
        (u.username && u.username.toLowerCase().includes(query))
    );
    renderUsersList(filtered, 'newchat-users', startPrivateChat);
}

function renderUsersList(users, containerId, onClick) {
    const container = document.getElementById(containerId);
    container.innerHTML = '';
    if (users.length === 0) {
        container.innerHTML = '<div style="text-align:center;padding:20px;color:var(--tg-text-secondary)">Ничего не найдено</div>';
        return;
    }
    users.forEach(user => {
        const item = document.createElement('div');
        item.className = 'user-item';
        item.innerHTML = `
            <img src="${user.avatar}" alt="" onerror="this.src='https://api.dicebear.com/7.x/avataaars/svg?seed=${user.id}'">
            <div class="user-item-info">
                <div class="user-item-name">${escapeHtml(user.firstName)} ${escapeHtml(user.lastName)}</div>
                <div class="user-item-status">${user.status === 'online' ? '🟢 онлайн' : '⚪ недавно'}</div>
            </div>
        `;
        item.onclick = () => onClick(user);
        container.appendChild(item);
    });
}

async function startPrivateChat(user) {
    const token = localStorage.getItem('talkgram_token');
    try {
        const res = await fetch(`${API_URL}/api/chats/private`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ userId: user.id })
        });
        const data = await res.json();
        await loadChats();
        closeModal('newchat-modal');
        openChat(data.chat);
    } catch (err) {
        showToast('Ошибка создания чата');
    }
}

// ====== НОВАЯ ГРУППА ======
function openNewGroup() {
    closeMenu();
    selectedMembers = [];
    document.getElementById('group-name').value = '';
    document.getElementById('group-desc').value = '';
    document.getElementById('selected-chips').innerHTML = '';
    loadUsersForGroup();
    openModal('newgroup-modal');
}

async function loadUsersForGroup() {
    const token = localStorage.getItem('talkgram_token');
    try {
        const res = await fetch(`${API_URL}/api/users`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        allUsers = await res.json();
        renderGroupUsers();
    } catch (err) {
        showToast('Ошибка загрузки контактов');
    }
}

function searchGroupMembers() {
    renderGroupUsers();
}

function renderGroupUsers() {
    const query = document.getElementById('group-search').value.toLowerCase();
    const filtered = allUsers.filter(u =>
        !selectedMembers.find(m => m.id === u.id) &&
        (u.firstName.toLowerCase().includes(query) || u.lastName.toLowerCase().includes(query))
    );
    const container = document.getElementById('group-users');
    container.innerHTML = '';
    filtered.forEach(user => {
        const item = document.createElement('div');
        item.className = 'user-item';
        item.innerHTML = `
            <img src="${user.avatar}" alt="" onerror="this.src='https://api.dicebear.com/7.x/avataaars/svg?seed=${user.id}'">
            <div class="user-item-info">
                <div class="user-item-name">${escapeHtml(user.firstName)} ${escapeHtml(user.lastName)}</div>
            </div>
            <div class="user-item-check"><i class="fas fa-check"></i></div>
        `;
        item.onclick = () => toggleMember(user);
        container.appendChild(item);
    });
}

function toggleMember(user) {
    const idx = selectedMembers.findIndex(m => m.id === user.id);
    if (idx === -1) {
        selectedMembers.push(user);
    } else {
        selectedMembers.splice(idx, 1);
    }
    renderSelectedChips();
    renderGroupUsers();
}

function renderSelectedChips() {
    const container = document.getElementById('selected-chips');
    container.innerHTML = selectedMembers.map(m => `
        <div class="chip">
            ${escapeHtml(m.firstName)}
            <button onclick="removeMember('${m.id}')"><i class="fas fa-times"></i></button>
        </div>
    `).join('');
}

function removeMember(userId) {
    selectedMembers = selectedMembers.filter(m => m.id !== userId);
    renderSelectedChips();
    renderGroupUsers();
}

function randomGroupAvatar() {
    const placeholder = document.querySelector('.group-avatar-placeholder');
    const seed = Math.random().toString(36).substring(7);
    placeholder.innerHTML = `<img src="https://api.dicebear.com/7.x/identicon/svg?seed=${seed}" alt="">`;
}

async function createGroup() {
    const name = document.getElementById('group-name').value.trim();
    if (!name) {
        showToast('Введите название группы');
        return;
    }
    if (selectedMembers.length === 0) {
        showToast('Добавьте участников');
        return;
    }
    const token = localStorage.getItem('talkgram_token');
    try {
        const res = await fetch(`${API_URL}/api/chats/group`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                name,
                description: document.getElementById('group-desc').value,
                members: selectedMembers.map(m => m.id)
            })
        });
        const data = await res.json();
        await loadChats();
        closeModal('newgroup-modal');
        openChat(data.chat);
    } catch (err) {
        showToast('Ошибка создания группы');
    }
}

// ====== НОВЫЙ КАНАЛ ======
function openNewChannel() {
    closeMenu();
    document.getElementById('channel-name').value = '';
    document.getElementById('channel-desc').value = '';
    openModal('newchannel-modal');
}

function randomChannelAvatar() {
    const placeholder = document.querySelector('#newchannel-modal .group-avatar-placeholder');
    const seed = Math.random().toString(36).substring(7);
    placeholder.innerHTML = `<img src="https://api.dicebear.com/7.x/identicon/svg?seed=${seed}" alt="">`;
}

async function createChannel() {
    const name = document.getElementById('channel-name').value.trim();
    if (!name) {
        showToast('Введите название канала');
        return;
    }
    const token = localStorage.getItem('talkgram_token');
    try {
        const res = await fetch(`${API_URL}/api/chats/channel`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                name,
                description: document.getElementById('channel-desc').value
            })
        });
        const data = await res.json();
        await loadChats();
        closeModal('newchannel-modal');
        openChat(data.chat);
    } catch (err) {
        showToast('Ошибка создания канала');
    }
}

// ====== КОНТАКТЫ ======
function openContacts() {
    closeMenu();
    loadContacts();
    openModal('contacts-modal');
}

async function loadContacts() {
    const token = localStorage.getItem('talkgram_token');
    try {
        const res = await fetch(`${API_URL}/api/users`, {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        allUsers = await res.json();
        renderContacts();
    } catch (err) {
        showToast('Ошибка загрузки контактов');
    }
}

function searchContacts() {
    renderContacts();
}

function renderContacts() {
    const query = document.getElementById('contacts-search').value.toLowerCase();
    const filtered = allUsers.filter(u =>
        u.firstName.toLowerCase().includes(query) ||
        u.lastName.toLowerCase().includes(query)
    );
    const container = document.getElementById('contacts-list');
    container.innerHTML = '';
    if (filtered.length === 0) {
        container.innerHTML = '<div style="text-align:center;padding:20px;color:var(--tg-text-secondary)">Нет контактов</div>';
        return;
    }
    filtered.forEach(user => {
        const item = document.createElement('div');
        item.className = 'user-item';
        item.innerHTML = `
            <img src="${user.avatar}" alt="" onerror="this.src='https://api.dicebear.com/7.x/avataaars/svg?seed=${user.id}'">
            <div class="user-item-info">
                <div class="user-item-name">${escapeHtml(user.firstName)} ${escapeHtml(user.lastName)}</div>
                <div class="user-item-status">${user.bio || (user.status === 'online' ? '🟢 онлайн' : '⚪ недавно')}</div>
            </div>
        `;
        item.onclick = () => {
            startPrivateChat(user);
            closeModal('contacts-modal');
        };
        container.appendChild(item);
    });
}

// ====== ЗВОНКИ ======
function openCalls() {
    closeMenu();
    showToast('История звонков');
}

async function startCall(type) {
    if (!currentChat || currentChat.type !== 'private') {
        showToast('Звонки только в личных чатах');
        return;
    }
    const otherId = currentChat.members?.find(id => id !== currentUser.id);
    if (!otherId) return;
    try {
        localStream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: type === 'video'
        });
        peerConnection = new RTCPeerConnection({
            iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
        });
        localStream.getTracks().forEach(track => {
            peerConnection.addTrack(track, localStream);
        });
        peerConnection.onicecandidate = (event) => {
            if (event.candidate) {
                socket.emit('iceCandidate', { toUserId: otherId, candidate: event.candidate });
            }
        };
        const offer = await peerConnection.createOffer();
        await peerConnection.setLocalDescription(offer);
        socket.emit('callOffer', {
            toUserId: otherId,
            offer,
            type
        });
        showCallModal(type === 'video' ? 'Видеозвонок' : 'Аудиозвонок', otherId, false);
    } catch (err) {
        showToast('Нет доступа к микрофону/камере');
    }
}

function showCallModal(callType, userId, isIncoming) {
    const user = allUsers.find(u => u.id === userId);
    const modal = document.getElementById('call-modal');
    document.getElementById('call-name').textContent = user ? `${user.firstName} ${user.lastName}` : 'Пользователь';
    document.getElementById('call-avatar').src = user?.avatar || 'https://api.dicebear.com/7.x/avataaars/svg?seed=user';
    document.getElementById('call-status').textContent = isIncoming ? 'Входящий звонок...' : 'Звонок...';
    document.getElementById('call-accept').style.display = isIncoming ? 'flex' : 'none';
    modal.classList.add('active');
}

function showIncomingCall(data) {
    currentCall = data;
    showCallModal(data.type, data.from, true);
}

async function acceptCall() {
    if (!currentCall) return;
    try {
        localStream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: currentCall.type === 'video'
        });
        peerConnection = new RTCPeerConnection({
            iceServers: [{ urls: 'stun:stun.l.google.com:19302' }]
        });
        localStream.getTracks().forEach(track => {
            peerConnection.addTrack(track, localStream);
        });
        peerConnection.onicecandidate = (event) => {
            if (event.candidate) {
                socket.emit('iceCandidate', { toUserId: currentCall.from, candidate: event.candidate });
            }
        };
        await peerConnection.setRemoteDescription(new RTCSessionDescription(currentCall.offer));
        const answer = await peerConnection.createAnswer();
        await peerConnection.setLocalDescription(answer);
        socket.emit('callAnswer', {
            callId: currentCall.callId,
            answer
        });
        document.getElementById('call-status').textContent = 'Соединение...';
    } catch (err) {
        showToast('Ошибка принятия звонка');
        endCall();
    }
}

function handleCallAccepted(data) {
    if (peerConnection) {
        peerConnection.setRemoteDescription(new RTCSessionDescription(data.answer));
    }
    document.getElementById('call-status').textContent = 'Разговор';
}

function endCall() {
    if (currentCall) {
        socket.emit('endCall', { callId: currentCall.callId });
    }
    endCallCleanup();
}

function endCallCleanup() {
    if (peerConnection) {
        peerConnection.close();
        peerConnection = null;
    }
    if (localStream) {
        localStream.getTracks().forEach(track => track.stop());
        localStream = null;
    }
    currentCall = null;
    document.getElementById('call-modal').classList.remove('active');
}

// ====== ПОДАРКИ И СТИКЕРЫ ======
async function loadGiftsAndStickers() {
    try {
        const [giftsRes, stickersRes] = await Promise.all([
            fetch(`${API_URL}/api/gifts`),
            fetch(`${API_URL}/api/stickers`)
        ]);
        gifts = await giftsRes.json();
        stickers = await stickersRes.json();
    } catch (err) {
        console.error('Ошибка загрузки подарков/стикеров:', err);
    }
}

function openGifts() {
    const grid = document.getElementById('gifts-grid');
    grid.innerHTML = gifts.map(g => `
        <div class="gift-item" onclick="sendGift('${g.id}')">
            <span class="emoji">${g.emoji}</span>
            <span class="name">${g.name}</span>
        </div>
    `).join('');
    openModal('gifts-modal');
}

function openStickers() {
    const grid = document.getElementById('stickers-grid');
    grid.innerHTML = stickers.map(s => `
        <div class="sticker-item" onclick="sendSticker('${s.id}')">
            ${s.emoji}
        </div>
    `).join('');
    openModal('stickers-modal');
}

// ====== ФАЙЛЫ ======
function openFilePicker() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*,video/*,audio/*';
    input.onchange = async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        showToast('Загрузка...');
        socket.emit('sendMessage', {
            chatId: currentChat.id,
            text: `📎 ${file.name}`,
            type: 'media',
            mediaUrl: URL.createObjectURL(file)
        });
    };
    input.click();
}

function handlePaste(event) {
    const items = event.clipboardData?.items;
    if (!items) return;
    for (let item of items) {
        if (item.type.indexOf('image') !== -1) {
            const blob = item.getAsFile();
            const url = URL.createObjectURL(blob);
            socket.emit('sendMessage', {
                chatId: currentChat.id,
                text: '',
                type: 'media',
                mediaUrl: url
            });
            event.preventDefault();
        }
    }
}

// ====== НАСТРОЙКИ ======
function openSettings() {
    closeMenu();
    openModal('settings-modal');
}

function toggleTheme() {
    const isDark = document.getElementById('dark-theme').checked;
    document.body.style.setProperty('--tg-bg', isDark ? '#0e1621' : '#ffffff');
    document.body.style.setProperty('--tg-sidebar', isDark ? '#17212b' : '#f5f5f5');
    document.body.style.setProperty('--tg-text', isDark ? '#ffffff' : '#000000');
}

// ====== ИЗБРАННОЕ ======
function openSaved() {
    closeMenu();
    showToast('Избранное');
}

// ====== ВКЛАДКИ ======
function showMainTab(tab) {
    document.querySelectorAll('.footer-btn').forEach(b => b.classList.remove('active'));
    event.currentTarget.classList.add('active');
    if (tab === 'contacts') {
        loadContacts();
        renderContactsView();
    } else if (tab === 'calls') {
        showToast('История звонков');
    } else if (tab === 'settings') {
        openSettings();
    } else {
        loadChats();
    }
}

function renderContactsView() {
    const list = document.getElementById('chat-list');
    list.innerHTML = '';
    allUsers.forEach(user => {
        const item = document.createElement('div');
        item.className = 'chat-item';
        item.onclick = () => startPrivateChat(user);
        item.innerHTML = `
            <div class="chat-avatar">
                <img src="${user.avatar}" alt="" onerror="this.src='https://api.dicebear.com/7.x/avataaars/svg?seed=${user.id}'">
                ${user.status === 'online' ? '<div class="online-badge"></div>' : ''}
            </div>
            <div class="chat-info">
                <div class="chat-name">${escapeHtml(user.firstName)} ${escapeHtml(user.lastName)}</div>
                <div class="chat-last-msg">${user.bio || (user.status === 'online' ? '🟢 онлайн' : '⚪ недавно')}</div>
            </div>
        `;
        list.appendChild(item);
    });
}

// ====== ЧАТ МЕНЮ ======
function toggleChatMenu() {
    showToast('Меню чата');
}

function backToList() {
    currentChat = null;
    renderChatList();
    document.getElementById('chat-area').innerHTML = `
        <div class="empty-state">
            <div class="empty-logo">
                <svg viewBox="0 0 240 240" width="200" height="200" opacity="0.3">
                    <circle cx="120" cy="120" r="110" fill="#28a8e9"/>
                    <path d="M85 120 L110 145 L165 90" stroke="white" stroke-width="15" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
            </div>
            <h2>TalkGram</h2>
            <p>Выберите чат, чтобы начать общение</p>
            <p class="empty-hint">TalkGram — быстрый, безопасный и бесплатный мессенджер</p>
        </div>
    `;
}

// ====== МОДАЛЬНЫЕ ОКНА ======
function openModal(id) {
    document.getElementById(id).classList.add('active');
}

function closeModal(id) {
    document.getElementById(id).classList.remove('active');
}

document.addEventListener('click', (e) => {
    if (e.target.classList.contains('modal')) {
        e.target.classList.remove('active');
    }
});

// ====== TOAST ======
function showToast(message) {
    const toast = document.getElementById('toast');
    toast.textContent = message;
    toast.classList.add('active');
    setTimeout(() => {
        toast.classList.remove('active');
    }, 3000);
}

// ====== УВЕДОМЛЕНИЯ ======
function playNotificationSound() {
    // Простой звук уведомления через Web Audio API
    try {
        const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const oscillator = audioCtx.createOscillator();
        const gainNode = audioCtx.createGain();
        oscillator.connect(gainNode);
        gainNode.connect(audioCtx.destination);
        oscillator.frequency.value = 800;
        oscillator.type = 'sine';
        gainNode.gain.value = 0.1;
        oscillator.start();
        setTimeout(() => {
            oscillator.stop();
            audioCtx.close();
        }, 200);
    } catch (e) {
        // Игнорируем ошибки звука
    }
}

// ====== ВЫХОД ======
function logout() {
    localStorage.removeItem('talkgram_token');
    if (socket) socket.disconnect();
    location.reload();
}

// ====== УТИЛИТЫ ======
function formatTime(timestamp) {
    if (!timestamp) return '';
    const date = new Date(timestamp);
    const now = new Date();
    const isToday = date.toDateString() === now.toDateString();
    if (isToday) {
        return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    }
    return date.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
}

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

// Экспорт для отладки
window.TalkGram = {
    get currentUser() { return currentUser; },
    get currentChat() { return currentChat; },
    get socket() { return socket; },
    API_URL
};
