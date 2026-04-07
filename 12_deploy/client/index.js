const fs = require('fs');
const path = require('path');
const axios = require('axios');
const inquirer = require('inquirer');
const WebSocket = require('ws');
require('dotenv').config();

const prompt = inquirer.createPromptModule();

// Настройки адресов из переменных окружения
const SERVER_URL = process.env.SERVER || 'http://localhost:3000';
const API_URL = `${SERVER_URL}/api`;
// Автоматически меняет http:// на ws:// или https:// на wss://
const WS_URL = SERVER_URL.replace(/^http/, 'ws');

// Путь к файлу сессии (ВАЖНО: должен быть объявлен до функций ниже)
const sessionFile = path.join(__dirname, '.session');

let activeTimers = [];
let oldTimers = [];
let wsClient = null;

// Помощники для работы с сессией
const saveSession = (id) => fs.writeFileSync(sessionFile, id);
const getSession = () => fs.existsSync(sessionFile) ? fs.readFileSync(sessionFile, 'utf8') : null;
const deleteSession = () => {
  if (fs.existsSync(sessionFile)) fs.unlinkSync(sessionFile);
  if (wsClient) {
    wsClient.close();
    wsClient = null;
  }
};

// Форматирование времени HH:MM:SS
const formatDuration = (ms) => {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600).toString().padStart(2, '0');
  const mins = Math.floor((totalSeconds % 3600) / 60).toString().padStart(2, '0');
  const secs = (totalSeconds % 60).toString().padStart(2, '0');
  return `${hours}:${mins}:${secs}`;
};

// --- ИНИЦИАЛИЗАЦИЯ WEBSOCKET ---
function initWebSocket(sessionId) {
  if (wsClient) return;

  const wsUrlWithAuth = `${WS_URL}?token=${sessionId}`;
  console.log(`\n[DEBUG] Connecting to WS: ${wsUrlWithAuth}`);

  wsClient = new WebSocket(wsUrlWithAuth);

  wsClient.on('open', () => {
    console.log('\n[WS] Connected to server successfully!');
  });

  wsClient.on('message', (data) => {
    try {
      const message = JSON.parse(data);

      if (message.type === 'all_timers') {
        activeTimers = message.timers.filter(t => t.isActive);
        oldTimers = message.timers.filter(t => !t.isActive);
      }

      if (message.type === 'active_timers') {
        activeTimers = message.timers;
      }
    } catch (e) {
      console.error('\n[WS] Error parsing message:', e.message);
    }
  });

  wsClient.on('error', (err) => {
    console.log('\n[WS] Connection error:', err.message);
  });

  wsClient.on('close', () => {
    wsClient = null;
  });
}

async function main() {
  console.log("Welcome to Timer CLI! Type 'exit' to quit.");

  // Авто-подключение при запуске, если сессия сохранена
  const existingSession = getSession();
  if (existingSession) {
    initWebSocket(existingSession);
  }

  while (true) {
    const { command } = await prompt([
      {
        type: 'list',
        name: 'command',
        message: 'Choose action:',
        choices: ['signup', 'login', 'start', 'stop', 'status', 'status old', 'logout', 'exit']
      }
    ]);

    if (command === 'exit') {
      if (wsClient) wsClient.close();
      process.exit();
    }

    const sessionId = getSession();

    if (!['signup', 'login'].includes(command) && !sessionId) {
      console.log('You need to login first');
      continue;
    }

    const client = axios.create({
      baseURL: API_URL,
      headers: { 'x-session-id': sessionId }
    });

    try {
      switch (command) {
        case 'signup':
        case 'login':
          const authData = await prompt([
            { type: 'input', name: 'username', message: 'Username:' },
            { type: 'password', name: 'password', message: 'Password:', mask: '*' }
          ]);
          const endpoint = command === 'signup' ? 'signup' : 'login';
          const { data } = await axios.post(`${API_URL}/${endpoint}`, authData);

          saveSession(data.sessionId);
          initWebSocket(data.sessionId);
          console.log('Success!');
          break;

        case 'logout':
          deleteSession();
          console.log('Logged out.');
          break;

        case 'start':
          const { desc } = await prompt([{ type: 'input', name: 'desc', message: 'Description:' }]);
          await client.post('/timers', { description: desc });
          break;

        case 'stop':
          const { id } = await prompt([{ type: 'input', name: 'id', message: 'Timer ID:' }]);
          await client.post(`/timers/${id}/stop`);
          break;

        case 'status':
        case 'status old':
          const list = command === 'status' ? activeTimers : oldTimers;
          if (list.length === 0) {
            console.log('No timers found. Wait a second for WS update or start a new one.');
          } else {
            console.table(list.map(t => ({
              ID: t._id || t.id,
              Task: t.description,
              Time: formatDuration(t.progress || (Date.now() - new Date(t.start).getTime()))
            })));
          }
          break;
      }
    } catch (err) {
      console.log('Error:', err.response?.data?.error || err.message);
    }
  }
}

main().catch(err => console.error(err));
