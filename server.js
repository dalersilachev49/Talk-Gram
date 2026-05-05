const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
require('dotenv').config();

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] },
  maxHttpBufferSize: 1e8
});

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.static('uploads'));

// Создаём папку для загрузок
if (!fs.existsSync('uploads')) fs.mkdirSync('uploads');

// ====== ХРАНИЛИЩЕ ======
const users = new Map();
const chats = new Map();
const onlineUsers = new Map();
const typingUsers = new Map();
const calls = new Map();

// Подарки/стикеры
const gifts = [
  { id: 'gift1', name: '❤️ Сердце', emoji: '❤️', price: 0 },
  { id: 'gift2', name: '🌹 Роза', emoji: '🌹', price: 0 },
  { id: 'gift3', name: '🎁 Подарок', emoji: '🎁', price: 0 },
  { id: 'gift4', name: '🌟 Звезда', emoji: '🌟', price: 0 },
  { id: 'gift5', name: '🔥 Огонь', emoji: '🔥', price: 0 },
  { id: 'gift6', name: '👍 Лайк', emoji: '👍', price: 0 },
  { id: 'gift7', name: '🎉 Праздник', emoji: '🎉', price: 0 },
  { id: 'gift8', name: '🦄 Единорог', emoji: '🦄', price: 0 },
];

const stickers = [
  { id: 'stk1', emoji: '😀', url: 'https://em-content.zobj.net/source/microsoft-teams/337/grinning-face_1f600.png' },
  { id: 'stk2', emoji: '😂', url: 'https://em-content.zobj.net/source/microsoft-teams/337/face-with-tears-of-joy_1f602.png' },
  { id: 'stk3', emoji: '😍', url: 'https://em-content.zobj.net/source/microsoft-teams/337/smiling-face-with-heart-eyes_1f60d.png' },
  { id: 'stk4', emoji: '🤔', url: 'https://em-content.zobj.net/source/microsoft-teams/337/thinking-face_1f914.png' },
  { id: 'stk5', emoji: '😎', url: 'https://em-content.zobj.net/source/microsoft-teams/337/smiling-face-with-sunglasses_1f60e.png' },
  { id: 'stk6', emoji: '🥳', url: 'https://em-content.zobj.net/source/microsoft-teams/337/partying-face_1f973.png' },
  { id: 'stk7', emoji: '😭', url: 'https://em-content.zobj.net/source/microsoft-teams/337/loudly-crying-face_1f62d.png' },
  { id: 'stk8', emoji: '😡', url: 'https://em-content.zobj.net/source/microsoft-teams/337/pouting-face_1f621.png' },
];

// ====== ПОМОЩНИКИ ======
const JWT_SECRET = process.env.JWT_SECRET || 'talkgram_secret';

function generateToken(userId) {
  return jwt.sign({ userId }, JWT_SECRET, { expiresIn: '30d' });
}

function verifyToken(token) {
  try { return jwt.verify(token, JWT_SECRET); } catch { return null; }
}

function authMiddleware(req, res, next) {
  const token = req.headers.authorization?.replace('Bearer ', '');
  const decoded = verifyToken(token);
  if (!decoded) return res.status(401).json({ error: 'Unauthorized' });
  req.userId = decoded.userId;
  next();
}

// ====== ЗАГРУЗКА ФАЙЛОВ ======
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, 'uploads/'),
  filename: (req, file, cb) => cb(null, uuidv4() + path.extname(file.originalname))
});
const upload = multer({ storage, limits: { fileSize: 50 * 1024 * 1024 } });

// ====== API РОУТЫ ======

// Регистрация
app.post('/api/auth/register', async (req, res) => {
  const { phone, password, firstName, lastName } = req.body;
  if (!phone || !password) return res.status(400).json({ error: 'Phone and password required' });

  const existing = Array.from(users.values()).find(u => u.phone === phone);
  if (existing) return res.status(400).json({ error: 'Phone already registered' });

  const userId = uuidv4();
  const hashedPassword = await bcrypt.hash(password, 10);

  const user = {
    id: userId,
    phone,
    password: hashedPassword,
    firstName: firstName || 'User',
    lastName: lastName || '',
    username: phone.replace(/\D/g, ''),
    avatar: `https://api.dicebear.com/7.x/avataaars/svg?seed=${userId}`,
    bio: '',
    status: 'online',
    lastSeen: new Date(),
    createdAt: new Date(),
    settings: { theme: 'dark', notifications: true }
  };

  users.set(userId, user);
  const token = generateToken(userId);

  res.json({
    token,
    user: {
      id: user.id,
      phone: user.phone,
      firstName: user.firstName,
      lastName: user.lastName,
      username: user.username,
      avatar: user.avatar,
      bio: user.bio
    }
  });
});

// Вход
app.post('/api/auth/login', async (req, res) => {
  const { phone, password } = req.body;
  const user = Array.from(users.values()).find(u => u.phone === phone);
  if (!user) return res.status(400).json({ error: 'User not found' });

  const valid = await bcrypt.compare(password, user.password);
  if (!valid) return res.status(400).json({ error: 'Invalid password' });

  const token = generateToken(user.id);
  res.json({
    token,
    user: {
      id: user.id,
      phone: user.phone,
      firstName: user.firstName,
      lastName: user.lastName,
      username: user.username,
      avatar: user.avatar,
      bio: user.bio
    }
  });
});

// Получить текущего пользователя
app.get('/api/auth/me', authMiddleware, (req, res) => {
  const user = users.get(req.userId);
  if (!user) return res.status(404).json({ error: 'User not found' });

  res.json({
    id: user.id,
    phone: user.phone,
    firstName: user.firstName,
    lastName: user.lastName,
    username: user.username,
    avatar: user.avatar,
    bio: user.bio,
    status: onlineUsers.has(user.id) ? 'online' : 'offline',
    lastSeen: user.lastSeen
  });
});

// Обновить профиль
app.put('/api/users/profile', authMiddleware, async (req, res) => {
  const user = users.get(req.userId);
  const { firstName, lastName, bio, avatar } = req.body;

  if (firstName) user.firstName = firstName;
  if (lastName !== undefined) user.lastName = lastName;
  if (bio !== undefined) user.bio = bio;
  if (avatar) user.avatar = avatar;

  res.json({
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    username: user.username,
    avatar: user.avatar,
    bio: user.bio
  });
});

// Загрузить аватар
app.post('/api/users/avatar', authMiddleware, upload.single('avatar'), (req, res) => {
  const user = users.get(req.userId);
  if (req.file) {
    user.avatar = `/uploads/${req.file.filename}`;
  }
  res.json({ avatar: user.avatar });
});

// Получить всех пользователей
app.get('/api/users', authMiddleware, (req, res) => {
  const allUsers = Array.from(users.values())
    .filter(u => u.id !== req.userId)
    .map(u => ({
      id: u.id,
      firstName: u.firstName,
      lastName: u.lastName,
      username: u.username,
      avatar: u.avatar,
      bio: u.bio,
      status: onlineUsers.has(u.id) ? 'online' : 'offline',
      lastSeen: u.lastSeen
    }));
  res.json(allUsers);
});

// Поиск пользователей
app.get('/api/users/search', authMiddleware, (req, res) => {
  const query = req.query.q?.toLowerCase() || '';
  const results = Array.from(users.values())
    .filter(u => u.id !== req.userId)
    .filter(u => 
      u.firstName.toLowerCase().includes(query) ||
      u.lastName.toLowerCase().includes(query) ||
      u.username.toLowerCase().includes(query)
    )
    .map(u => ({
      id: u.id,
      firstName: u.firstName,
      lastName: u.lastName,
      username: u.username,
      avatar: u.avatar,
      bio: u.bio,
      status: onlineUsers.has(u.id) ? 'online' : 'offline'
    }));
  res.json(results);
});

// ====== ЧАТЫ ======

// Создать личный чат
app.post('/api/chats/private', authMiddleware, (req, res) => {
  const { userId } = req.body;
  const myId = req.userId;

  const existing = Array.from(chats.values()).find(c =>
    c.type === 'private' &&
    c.members.includes(myId) &&
    c.members.includes(userId)
  );

  if (existing) return res.json({ chat: existing });

  const otherUser = users.get(userId);
  const me = users.get(myId);

  const chat = {
    id: uuidv4(),
    name: `${otherUser.firstName} ${otherUser.lastName}`,
    type: 'private',
    avatar: otherUser.avatar,
    members: [myId, userId],
    messages: [],
    pinned: false,
    muted: false,
    unreadCount: 0,
    createdAt: new Date()
  };

  chats.set(chat.id, chat);
  res.json({ chat });
});

// Создать группу
app.post('/api/chats/group', authMiddleware, (req, res) => {
  const { name, members, description } = req.body;
  const myId = req.userId;

  const chat = {
    id: uuidv4(),
    name,
    description: description || '',
    type: 'group',
    avatar: `https://api.dicebear.com/7.x/identicon/svg?seed=${name}`,
    members: [myId, ...members],
    adminIds: [myId],
    messages: [],
    pinned: false,
    muted: false,
    unreadCount: 0,
    createdAt: new Date()
  };

  chats.set(chat.id, chat);
  res.json({ chat });
});

// Создать канал
app.post('/api/chats/channel', authMiddleware, (req, res) => {
  const { name, description } = req.body;
  const myId = req.userId;

  const chat = {
    id: uuidv4(),
    name,
    description: description || '',
    type: 'channel',
    avatar: `https://api.dicebear.com/7.x/identicon/svg?seed=${name}`,
    members: [myId],
    adminIds: [myId],
    subscribers: [],
    messages: [],
    pinned: false,
    muted: false,
    unreadCount: 0,
    createdAt: new Date()
  };

  chats.set(chat.id, chat);
  res.json({ chat });
});

// Подписаться на канал
app.post('/api/chats/:chatId/join', authMiddleware, (req, res) => {
  const chat = chats.get(req.params.chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });

  if (!chat.members.includes(req.userId)) {
    chat.members.push(req.userId);
    if (chat.type === 'channel' && !chat.subscribers.includes(req.userId)) {
      chat.subscribers.push(req.userId);
    }
  }

  res.json({ chat });
});

// Получить мои чаты
app.get('/api/chats', authMiddleware, (req, res) => {
  const myId = req.userId;
  const myChats = Array.from(chats.values())
    .filter(c => c.members.includes(myId))
    .map(c => {
      const lastMsg = c.messages[c.messages.length - 1];
      const unread = c.messages.filter(m => 
        !m.readBy?.includes(myId) && m.senderId !== myId
      ).length;

      let displayName = c.name;
      let displayAvatar = c.avatar;

      if (c.type === 'private') {
        const otherId = c.members.find(id => id !== myId);
        const other = users.get(otherId);
        if (other) {
          displayName = `${other.firstName} ${other.lastName}`;
          displayAvatar = other.avatar;
        }
      }

      return {
        id: c.id,
        name: displayName,
        type: c.type,
        avatar: displayAvatar,
        lastMessage: lastMsg ? {
          text: lastMsg.text,
          senderId: lastMsg.senderId,
          timestamp: lastMsg.timestamp,
          type: lastMsg.type
        } : null,
        unreadCount: unread,
        pinned: c.pinned,
        muted: c.muted,
        members: c.members.length
      };
    })
    .sort((a, b) => {
      if (a.pinned && !b.pinned) return -1;
      if (!a.pinned && b.pinned) return 1;
      const aTime = a.lastMessage?.timestamp || 0;
      const bTime = b.lastMessage?.timestamp || 0;
      return new Date(bTime) - new Date(aTime);
    });

  res.json(myChats);
});

// Получить сообщения чата
app.get('/api/chats/:chatId/messages', authMiddleware, (req, res) => {
  const chat = chats.get(req.params.chatId);
  if (!chat || !chat.members.includes(req.userId)) {
    return res.status(403).json({ error: 'Access denied' });
  }

  chat.messages.forEach(m => {
    if (!m.readBy) m.readBy = [];
    if (!m.readBy.includes(req.userId)) {
      m.readBy.push(req.userId);
    }
  });

  res.json({ messages: chat.messages });
});

// Получить подарки и стикеры
app.get('/api/gifts', (req, res) => res.json(gifts));
app.get('/api/stickers', (req, res) => res.json(stickers));

// Закрепить/открепить чат
app.post('/api/chats/:chatId/pin', authMiddleware, (req, res) => {
  const chat = chats.get(req.params.chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  chat.pinned = !chat.pinned;
  res.json({ pinned: chat.pinned });
});

// Заглушить/включить чат
app.post('/api/chats/:chatId/mute', authMiddleware, (req, res) => {
  const chat = chats.get(req.params.chatId);
  if (!chat) return res.status(404).json({ error: 'Chat not found' });
  chat.muted = !chat.muted;
  res.json({ muted: chat.muted });
});

// ====== SOCKET.IO (REAL-TIME) ======

io.on('connection', (socket) => {
  console.log('Connected:', socket.id);

  // Авторизация
  socket.on('auth', (token) => {
    const decoded = verifyToken(token);
    if (decoded) {
      const userId = decoded.userId;
      socket.userId = userId;
      onlineUsers.set(userId, socket.id);

      const user = users.get(userId);
      if (user) {
        user.status = 'online';
        user.lastSeen = new Date();
      }

      socket.broadcast.emit('userOnline', { userId });
      socket.emit('authSuccess', { userId });

      // Отправляем список онлайн
      const onlineList = Array.from(onlineUsers.keys());
      socket.emit('onlineList', onlineList);
    }
  });

  // Присоединение к чату
  socket.on('joinChat', (chatId) => {
    socket.join(chatId);
  });

  // Отправка сообщения
  socket.on('sendMessage', (data) => {
    const { chatId, text, type = 'text', mediaUrl, replyTo, giftId, stickerId, reactions } = data;
    const userId = socket.userId;
    if (!userId) return;

    const chat = chats.get(chatId);
    if (!chat || !chat.members.includes(userId)) return;

    // Для каналов — только админ
    if (chat.type === 'channel' && !chat.adminIds?.includes(userId)) {
      socket.emit('error', { message: 'Only admins can post in channels' });
      return;
    }

    const sender = users.get(userId);
    const message = {
      id: uuidv4(),
      chatId,
      senderId: userId,
      senderName: `${sender.firstName} ${sender.lastName}`,
      senderAvatar: sender.avatar,
      text,
      type,
      mediaUrl,
      replyTo,
      giftId,
      stickerId,
      reactions: reactions || [],
      timestamp: new Date().toISOString(),
      readBy: [userId],
      edited: false,
      forwarded: false
    };

    chat.messages.push(message);

    io.to(chatId).emit('newMessage', message);

    // Обновление списка чатов
    chat.members.forEach(memberId => {
      const memberSocket = Array.from(io.sockets.sockets.values())
        .find(s => s.userId === memberId && s.id !== socket.id);
      if (memberSocket) {
        memberSocket.emit('chatUpdated', {
          chatId: chat.id,
          lastMessage: message,
          unreadCount: chat.messages.filter(m => 
            !m.readBy?.includes(memberId) && m.senderId !== memberId
          ).length
        });
      }
    });
  });

  // Редактировать сообщение
  socket.on('editMessage', (data) => {
    const { chatId, messageId, text } = data;
    const chat = chats.get(chatId);
    if (!chat) return;

    const msg = chat.messages.find(m => m.id === messageId);
    if (msg && msg.senderId === socket.userId) {
      msg.text = text;
      msg.edited = true;
      msg.editTime = new Date().toISOString();
      io.to(chatId).emit('messageEdited', { messageId, text, editTime: msg.editTime });
    }
  });

  // Удалить сообщение
  socket.on('deleteMessage', (data) => {
    const { chatId, messageId } = data;
    const chat = chats.get(chatId);
    if (!chat) return;

    const idx = chat.messages.findIndex(m => m.id === messageId);
    if (idx !== -1 && chat.messages[idx].senderId === socket.userId) {
      chat.messages.splice(idx, 1);
      io.to(chatId).emit('messageDeleted', { messageId });
    }
  });

  // Поставить реакцию
  socket.on('addReaction', (data) => {
    const { chatId, messageId, emoji } = data;
    const chat = chats.get(chatId);
    if (!chat) return;

    const msg = chat.messages.find(m => m.id === messageId);
    if (msg) {
      if (!msg.reactions) msg.reactions = [];
      const existing = msg.reactions.find(r => r.userId === socket.userId);
      if (existing) {
        existing.emoji = emoji;
      } else {
        msg.reactions.push({ userId: socket.userId, emoji });
      }
      io.to(chatId).emit('reactionAdded', { messageId, reactions: msg.reactions });
    }
  });

  // Печатает...
  socket.on('typing', (data) => {
    const { chatId } = data;
    if (!typingUsers.has(chatId)) typingUsers.set(chatId, new Set());
    typingUsers.get(chatId).add(socket.userId);

    socket.to(chatId).emit('userTyping', {
      userId: socket.userId,
      nickname: users.get(socket.userId)?.firstName
    });

    setTimeout(() => {
      if (typingUsers.has(chatId)) {
        typingUsers.get(chatId).delete(socket.userId);
        if (typingUsers.get(chatId).size === 0) {
          socket.to(chatId).emit('userStoppedTyping', { userId: socket.userId });
        }
      }
    }, 3000);
  });

  // Остановил печатать
  socket.on('stopTyping', (data) => {
    const { chatId } = data;
    if (typingUsers.has(chatId)) {
      typingUsers.get(chatId).delete(socket.userId);
    }
    socket.to(chatId).emit('userStoppedTyping', { userId: socket.userId });
  });

  // Звонок — предложение
  socket.on('callOffer', (data) => {
    const { toUserId, offer, type } = data;
    const toSocket = Array.from(io.sockets.sockets.values())
      .find(s => s.userId === toUserId);

    if (toSocket) {
      const callId = uuidv4();
      calls.set(callId, {
        id: callId,
        from: socket.userId,
        to: toUserId,
        type,
        status: 'ringing'
      });

      toSocket.emit('incomingCall', {
        callId,
        from: socket.userId,
        fromName: users.get(socket.userId)?.firstName,
        type
      });
    }
  });

  // Ответ на звонок
  socket.on('callAnswer', (data) => {
    const { callId, answer } = data;
    const call = calls.get(callId);
    if (call) {
      call.status = 'connected';
      const fromSocket = Array.from(io.sockets.sockets.values())
        .find(s => s.userId === call.from);
      if (fromSocket) {
        fromSocket.emit('callAccepted', { callId, answer });
      }
    }
  });

  // ICE кандидат
  socket.on('iceCandidate', (data) => {
    const { toUserId, candidate } = data;
    const toSocket = Array.from(io.sockets.sockets.values())
      .find(s => s.userId === toUserId);
    if (toSocket) {
      toSocket.emit('iceCandidate', { candidate });
    }
  });

  // Завершить звонок
  socket.on('endCall', (data) => {
    const { callId } = data;
    const call = calls.get(callId);
    if (call) {
      const otherId = call.from === socket.userId ? call.to : call.from;
      const otherSocket = Array.from(io.sockets.sockets.values())
        .find(s => s.userId === otherId);
      if (otherSocket) {
        otherSocket.emit('callEnded', { callId });
      }
      calls.delete(callId);
    }
  });

  // Отключение
  socket.on('disconnect', () => {
    const userId = socket.userId;
    if (userId) {
      onlineUsers.delete(userId);
      const user = users.get(userId);
      if (user) {
        user.status = 'offline';
        user.lastSeen = new Date();
      }
      socket.broadcast.emit('userOffline', { userId });
    }
    console.log('Disconnected:', socket.id);
  });
});

// ====== ЗАПУСК ======
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log('🚀 TalkGram сервер запущен!');
  console.log(`📡 API: http://localhost:${PORT}`);
  console.log(`🔌 WebSocket: ws://localhost:${PORT}`);
  console.log('');
  console.log('Для запуска:');
  console.log('1. cd backend && npm install');
  console.log('2. npm start');
  console.log('3. Открой frontend/index.html в браузере');
});
