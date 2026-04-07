const express = require('express');
const { createServer } = require('http');
const { WebSocketServer, WebSocket } = require('ws');
const { nanoid } = require('nanoid');
require('dotenv').config();

const app = express();
app.use(express.json());

const PORT = process.env.PORT || 3000;

// Имитация базы данных
const users = []; 
const timers = []; 

const findUserBySession = (sid) => users.find(u => u.sessionId === sid);

const getTimersForUser = (userId) => {
  return timers
    .filter(t => t.userId === userId)
    .map(t => ({
      ...t,
      progress: t.isActive ? Date.now() - new Date(t.start).getTime() : null
    }));
};

const sendToUser = (userId, type, data) => {
  wss.clients.forEach(client => {
    if (client.readyState === WebSocket.OPEN && client.userId === userId) {
      client.send(JSON.stringify({ type, ...data }));
    }
  });
};

// --- HTTP API ---

app.post('/api/signup', (req, res) => {
  const { username, password } = req.body;
  const sessionId = nanoid();
  users.push({ username, password, sessionId });
  res.json({ sessionId });
});

app.post('/api/login', (req, res) => {
  const { username, password } = req.body;
  const user = users.find(u => u.username === username && u.password === password);
  if (!user) return res.status(401).json({ error: 'Wrong auth' });
  user.sessionId = nanoid();
  res.json({ sessionId: user.sessionId });
});

app.post('/api/timers', (req, res) => {
  const user = findUserBySession(req.headers['x-session-id']);
  if (!user) return res.status(401).end();

  const newTimer = {
    _id: nanoid(),
    userId: user.sessionId,
    description: req.body.description,
    start: new Date().toISOString(),
    isActive: true
  };
  timers.push(newTimer);
  
  res.json(newTimer);
  sendToUser(user.sessionId, 'all_timers', { timers: getTimersForUser(user.sessionId) });
});

app.post('/api/timers/:id/stop', (req, res) => {
  const user = findUserBySession(req.headers['x-session-id']);
  const timer = timers.find(t => t._id === req.params.id && t.userId === user?.sessionId);
  if (!timer) return res.status(404).end();

  timer.isActive = false;
  timer.end = new Date().toISOString();
  
  res.json({ status: 'ok' });
  sendToUser(user.sessionId, 'all_timers', { timers: getTimersForUser(user.sessionId) });
});

// --- WEBSOCKET ---

const server = createServer(app);
const wss = new WebSocketServer({ server });

wss.on('connection', (ws, req) => {
  
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const sessionId = req.headers['x-session-id'] || url.searchParams.get('token');
  
  const user = findUserBySession(sessionId);

  if (!user) {
    console.log(`[WS] Connection rejected: invalid session ${sessionId}`);
    ws.close(4001, 'Unauthorized');
    return;
  }

  ws.userId = sessionId; 
  console.log(`User ${user.username} connected via WS`);

  ws.send(JSON.stringify({
    type: 'all_timers',
    timers: getTimersForUser(sessionId)
  }));
});

setInterval(() => {
  const activeSessions = new Set([...wss.clients].map(c => c.userId));
  
  activeSessions.forEach(sid => {
    if (!sid) return;
    const activeOnly = getTimersForUser(sid).filter(t => t.isActive);
    sendToUser(sid, 'active_timers', { timers: activeOnly });
  });
}, 1000);

server.listen(PORT, () => {
  console.log(`Server started on http://localhost:${PORT}`);
});