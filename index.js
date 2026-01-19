// ═══════════════════════════════════════════════════════
// 🤖 Minecraft Telegram Bot Controller v4.0 - Node.js
// ═══════════════════════════════════════════════════════

require('dotenv').config();
const mineflayer = require('mineflayer');
const TelegramBot = require('node-telegram-bot-api');
const express = require('express');
const fs = require('fs');
const path = require('path');

// ═══════════════════════════════════════════════════════
// 📝 Configuration
// ═══════════════════════════════════════════════════════

const CONFIG = {
  telegram: {
    botToken: process.env.BOT_TOKEN || '',
    adminIds: (process.env.ADMIN_IDS || '').split(',').map(id => parseInt(id.trim())).filter(id => !isNaN(id))
  },
  server: {
    host: process.env.MC_HOST || 'localhost',
    port: parseInt(process.env.MC_PORT) || 25565,
    version: process.env.MC_VERSION || '1.20.4',
    auth: process.env.MC_AUTH || 'offline'
  },
  bot: {
    username: process.env.MC_USERNAME || 'TelegramBot',
    autoReconnect: process.env.AUTO_RECONNECT !== 'false',
    reconnectDelay: parseInt(process.env.RECONNECT_DELAY) || 10000,
    maxReconnectAttempts: parseInt(process.env.MAX_RECONNECT_ATTEMPTS) || 10,
    registerCmd: process.env.REGISTER_CMD || '',
    loginCmd: process.env.LOGIN_CMD || ''
  },
  app: {
    port: parseInt(process.env.PORT) || 3000,
    webhookUrl: process.env.WEBHOOK_URL || ''
  }
};

// التحقق من الإعدادات الأساسية
if (!CONFIG.telegram.botToken) {
  console.error('❌ Error: BOT_TOKEN not set!');
  process.exit(1);
}

if (CONFIG.telegram.adminIds.length === 0) {
  console.error('❌ Error: ADMIN_IDS not set!');
  process.exit(1);
}

// ═══════════════════════════════════════════════════════
// 🤖 Telegram Bot Setup
// ═══════════════════════════════════════════════════════

const telegramBot = new TelegramBot(CONFIG.telegram.botToken, { 
  polling: !CONFIG.app.webhookUrl 
});

const app = express();
app.use(express.json());

// ═══════════════════════════════════════════════════════
// 🎮 Minecraft Bot Controller Class
// ═══════════════════════════════════════════════════════

class MinecraftBotController {
  constructor() {
    this.bot = null;
    this.isRunning = false;
    this.isConnecting = false;
    this.stopRequested = false;
    this.reconnectAttempts = 0;
    this.reconnectTimeout = null;
    this.notificationChats = new Set();
    this.lastError = null;
    this.chatHistory = [];
    this.connectedPlayers = new Set();
    
    this.stats = {
      startTime: null,
      messagesSent: 0,
      messagesReceived: 0,
      deaths: 0,
      reconnects: 0
    };

    // Keep-alive mechanism
    this.keepAliveInterval = null;
    this.lastActivity = Date.now();
  }

  // ═══════════════════════════════════════════════════════
  // 🔧 Helper Methods
  // ═══════════════════════════════════════════════════════

  addChatMessage(username, message) {
    const timestamp = new Date().toLocaleTimeString('ar-SA', { hour12: false });
    this.chatHistory.push(`[${timestamp}] <${username}> ${message}`);
    if (this.chatHistory.length > 50) {
      this.chatHistory.shift();
    }
  }

  notifyAdmins(message) {
    this.notificationChats.forEach(chatId => {
      telegramBot.sendMessage(chatId, `🔔 ${message}`, { parse_mode: 'Markdown' }).catch(err => {
        console.error(`Failed to notify ${chatId}:`, err.message);
      });
    });
  }

  getUptime() {
    if (!this.stats.startTime) return 'N/A';
    const elapsed = Date.now() - this.stats.startTime;
    const hours = Math.floor(elapsed / 3600000);
    const minutes = Math.floor((elapsed % 3600000) / 60000);
    const seconds = Math.floor((elapsed % 60000) / 1000);
    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  }

  // ═══════════════════════════════════════════════════════
  // 🚀 Start Minecraft Bot
  // ═══════════════════════════════════════════════════════

  async startBot() {
    if (this.isRunning) {
      return { success: false, message: '⚠️ البوت يعمل بالفعل!' };
    }

    if (this.isConnecting) {
      return { success: false, message: '⏳ جاري الاتصال بالفعل...' };
    }

    try {
      this.isConnecting = true;
      this.stopRequested = false;

      const botOptions = {
        host: CONFIG.server.host,
        port: CONFIG.server.port,
        username: CONFIG.bot.username,
        version: CONFIG.server.version,
        checkTimeoutInterval: 60000,
        hideErrors: false
      };

      if (CONFIG.server.auth === 'microsoft') {
        botOptions.auth = 'microsoft';
      } else if (CONFIG.server.auth === 'mojang') {
        botOptions.auth = 'mojang';
      }

      console.log(`🔌 Connecting to ${botOptions.host}:${botOptions.port} as ${botOptions.username}...`);

      this.bot = mineflayer.createBot(botOptions);

      // ═══════════════════════════════════════════════════════
      // 📡 Event Handlers
      // ═══════════════════════════════════════════════════════

      this.bot.once('login', () => {
        this.isRunning = true;
        this.isConnecting = false;
        this.reconnectAttempts = 0;
        this.lastError = null;
        this.stats.startTime = Date.now();
        
        console.log(`✅ Logged in as ${this.bot.username}`);
        this.notifyAdmins(`✅ تم الاتصال بنجاح!\n🎮 السيرفر: ${CONFIG.server.host}`);

        // Auto-login after 3 seconds
        setTimeout(() => {
          if (CONFIG.bot.registerCmd) {
            console.log('📝 Sending register command...');
            this.bot.chat(CONFIG.bot.registerCmd);
            this.stats.messagesSent++;
          }
          
          setTimeout(() => {
            if (CONFIG.bot.loginCmd) {
              console.log('🔐 Sending login command...');
              this.bot.chat(CONFIG.bot.loginCmd);
              this.stats.messagesSent++;
            }
          }, 2000);
        }, 3000);

        // Start keep-alive
        this.startKeepAlive();
      });

      this.bot.on('spawn', () => {
        console.log('🎮 Bot spawned in world!');
        if (this.bot.chat) {
          this.bot.chat('🎮 البوت جاهز!');
          this.stats.messagesSent++;
        }
      });

      this.bot.on('chat', (username, message) => {
        try {
          if (username === this.bot.username) return;

          this.stats.messagesReceived++;
          this.addChatMessage(username, message);
          this.lastActivity = Date.now();
          
          console.log(`💬 <${username}> ${message}`);

          // In-game commands
          if (message.startsWith(';pos')) {
            const pos = this.bot.entity.position;
            this.bot.chat(`📍 X:${pos.x.toFixed(1)} Y:${pos.y.toFixed(1)} Z:${pos.z.toFixed(1)}`);
            this.stats.messagesSent++;
          } else if (message.startsWith(';start')) {
            this.bot.chat('✅ بدأت الحركة!');
            this.bot.setControlState('forward', true);
            this.bot.setControlState('sprint', true);
            this.stats.messagesSent++;
          } else if (message.startsWith(';stop')) {
            this.bot.chat('⛔ توقفت!');
            this.bot.clearControlStates();
            this.stats.messagesSent++;
          } else if (message.startsWith(';stats')) {
            this.bot.chat(`💚 HP:${this.bot.health}/20 🍖 Food:${this.bot.food}/20`);
            this.stats.messagesSent++;
          } else if (message.startsWith(';help')) {
            this.bot.chat('📖 Commands: ;pos ;start ;stop ;stats ;help');
            this.stats.messagesSent++;
          }
        } catch (err) {
          console.error('Error in chat handler:', err);
        }
      });

      this.bot.on('death', () => {
        this.stats.deaths++;
        console.log(`💀 Bot died (Total: ${this.stats.deaths})`);
        this.notifyAdmins(`💀 البوت مات! (إجمالي: ${this.stats.deaths})`);
        
        if (this.bot.chat) {
          this.bot.chat('💀 إعادة الإحياء...');
          this.stats.messagesSent++;
        }
      });

      this.bot.on('kicked', (reason) => {
        const kickReason = JSON.stringify(reason);
        console.log(`⚠️ Kicked: ${kickReason}`);
        this.lastError = `Kicked: ${kickReason}`;
        this.notifyAdmins(`⚠️ تم طرد البوت!\nالسبب: ${kickReason}`);
        this.handleDisconnect();
      });

      this.bot.on('end', (reason) => {
        const endReason = reason || 'Connection ended';
        console.log(`🔌 Disconnected: ${endReason}`);
        this.lastError = endReason;
        this.handleDisconnect();
      });

      this.bot.on('error', (err) => {
        console.error('❌ Bot Error:', err.message);
        this.lastError = err.message;
        
        if (!this.isConnecting) {
          this.notifyAdmins(`❌ خطأ: ${err.message.substring(0, 100)}`);
        }
      });

      this.bot.on('playerJoined', (player) => {
        const username = player.username;
        console.log(`👋 ${username} joined`);
        this.connectedPlayers.add(username);
        this.notifyAdmins(`👋 ${username} انضم للعبة`);
      });

      this.bot.on('playerLeft', (player) => {
        const username = player.username;
        console.log(`👋 ${username} left`);
        this.connectedPlayers.delete(username);
        this.notifyAdmins(`👋 ${username} غادر اللعبة`);
      });

      return { success: true, message: '✅ جاري الاتصال بالسيرفر...' };

    } catch (err) {
      this.isConnecting = false;
      this.isRunning = false;
      this.lastError = err.message;
      console.error('❌ Failed to start bot:', err);
      return { success: false, message: `❌ خطأ: ${err.message}` };
    }
  }

  // ═══════════════════════════════════════════════════════
  // 🔄 Reconnection Logic
  // ═══════════════════════════════════════════════════════

  handleDisconnect() {
    this.isRunning = false;
    this.isConnecting = false;
    this.stopKeepAlive();

    if (this.stopRequested) {
      console.log('🛑 Stop was requested, not reconnecting');
      return;
    }

    if (!CONFIG.bot.autoReconnect) {
      console.log('🔴 Auto-reconnect disabled');
      this.notifyAdmins('🔴 البوت غير متصل. استخدم /restart للاتصال مرة أخرى.');
      return;
    }

    if (this.reconnectAttempts >= CONFIG.bot.maxReconnectAttempts) {
      console.log(`❌ Max reconnect attempts reached (${this.reconnectAttempts})`);
      this.notifyAdmins(`❌ فشل الاتصال بعد ${this.reconnectAttempts} محاولات!\nاستخدم /restart للمحاولة مرة أخرى.`);
      return;
    }

    this.reconnectAttempts++;
    this.stats.reconnects++;
    
    console.log(`🔄 Reconnecting in ${CONFIG.bot.reconnectDelay / 1000}s (Attempt ${this.reconnectAttempts}/${CONFIG.bot.maxReconnectAttempts})...`);
    this.notifyAdmins(`🔄 إعادة الاتصال... (المحاولة ${this.reconnectAttempts}/${CONFIG.bot.maxReconnectAttempts})`);

    this.reconnectTimeout = setTimeout(() => {
      this.startBot();
    }, CONFIG.bot.reconnectDelay);
  }

  // ═══════════════════════════════════════════════════════
  // 🛑 Stop Bot
  // ═══════════════════════════════════════════════════════

  stopBot() {
    try {
      this.stopRequested = true;
      this.isRunning = false;
      this.isConnecting = false;

      if (this.reconnectTimeout) {
        clearTimeout(this.reconnectTimeout);
        this.reconnectTimeout = null;
      }

      this.stopKeepAlive();

      if (this.bot) {
        this.bot.quit();
        this.bot = null;
      }

      console.log('🛑 Bot stopped');
      return { success: true, message: '✅ تم إيقاف البوت بنجاح' };
    } catch (err) {
      console.error('Error stopping bot:', err);
      return { success: false, message: `❌ خطأ: ${err.message}` };
    }
  }

  // ═══════════════════════════════════════════════════════
  // 🔄 Restart Bot
  // ═══════════════════════════════════════════════════════

  async restartBot() {
    console.log('🔄 Restarting bot...');
    this.stopBot();
    
    await new Promise(resolve => setTimeout(resolve, 3000));
    
    this.reconnectAttempts = 0;
    this.lastError = null;
    
    return this.startBot();
  }

  // ═══════════════════════════════════════════════════════
  // 💓 Keep-Alive Mechanism
  // ═══════════════════════════════════════════════════════

  startKeepAlive() {
    this.stopKeepAlive();
    
    // Send anti-AFK action every 30 seconds
    this.keepAliveInterval = setInterval(() => {
      if (!this.bot || !this.isRunning) return;

      try {
        // Small random movement to prevent AFK kick
        const randomYaw = Math.random() * Math.PI * 2;
        this.bot.look(randomYaw, 0, true);
        
        this.lastActivity = Date.now();
      } catch (err) {
        console.error('Keep-alive error:', err.message);
      }
    }, 30000);
  }

  stopKeepAlive() {
    if (this.keepAliveInterval) {
      clearInterval(this.keepAliveInterval);
      this.keepAliveInterval = null;
    }
  }

  // ═══════════════════════════════════════════════════════
  // 📊 Get Status
  // ═══════════════════════════════════════════════════════

  getStatus() {
    if (!this.isRunning || !this.bot) {
      let status = '🔴 *البوت غير متصل*\n\n';
      
      if (this.lastError) {
        const errorShort = this.lastError.substring(0, 150);
        status += `❌ آخر خطأ:\n\`${errorShort}\`\n\n`;
      }
      
      if (this.reconnectAttempts > 0) {
        status += `🔄 محاولات إعادة الاتصال: ${this.reconnectAttempts}/${CONFIG.bot.maxReconnectAttempts}\n\n`;
      }
      
      if (this.isConnecting) {
        status += '⏳ جاري إعادة الاتصال...\n\n';
      }
      
      status += '💡 استخدم /restart لإعادة المحاولة';
      return status;
    }

    try {
      const pos = this.bot.entity.position;
      const health = this.bot.health || 0;
      const food = this.bot.food || 0;
      const players = Object.keys(this.bot.players || {}).length;

      return `🟢 *البوت متصل*

📍 *الموقع:*
   X: \`${pos.x.toFixed(2)}\`
   Y: \`${pos.y.toFixed(2)}\`
   Z: \`${pos.z.toFixed(2)}\`

💚 *الصحة:* ${health}/20
🍖 *الطعام:* ${food}/20
👥 *اللاعبين:* ${players}

⏱️ *وقت التشغيل:* \`${this.getUptime()}\`
💬 *رسائل مرسلة:* ${this.stats.messagesSent}
📨 *رسائل مستلمة:* ${this.stats.messagesReceived}
💀 *عدد الموت:* ${this.stats.deaths}
🔄 *إعادة الاتصال:* ${this.stats.reconnects}`;

    } catch (err) {
      return `🔴 *خطأ في الحصول على الحالة*\n\n❌ ${err.message}`;
    }
  }

  // ═══════════════════════════════════════════════════════
  // 💬 Send Chat Message
  // ═══════════════════════════════════════════════════════

  sendChatMessage(message) {
    if (!this.isRunning || !this.bot) {
      return { success: false, message: '⚠️ البوت غير متصل!' };
    }

    try {
      this.bot.chat(message);
      this.stats.messagesSent++;
      return { success: true, message: `✅ تم إرسال: \`${message}\`` };
    } catch (err) {
      return { success: false, message: `❌ خطأ: ${err.message}` };
    }
  }

  getChatHistory() {
    if (this.chatHistory.length === 0) {
      return '📭 لا توجد رسائل حتى الآن';
    }
    
    const recent = this.chatHistory.slice(-20).join('\n');
    return `💬 *آخر 20 رسالة:*\n\n\`\`\`\n${recent}\n\`\`\``;
  }
}

// ═══════════════════════════════════════════════════════
// 🎮 Initialize Controller
// ═══════════════════════════════════════════════════════

const controller = new MinecraftBotController();

// ═══════════════════════════════════════════════════════
// 🤖 Telegram Bot Commands
// ═══════════════════════════════════════════════════════

function isAdmin(userId) {
  return CONFIG.telegram.adminIds.includes(userId);
}

// Start Command
telegramBot.onText(/\/start/, (msg) => {
  const chatId = msg.chat.id;
  controller.notificationChats.add(chatId);
  
  const welcomeText = `🎮 *Minecraft Bot Controller v4.0*

مرحباً! أنا بوت للتحكم في بوت الماين كرافت 24/7

📡 *معلومات السيرفر:*
🌐 Host: \`${CONFIG.server.host}\`
🔌 Port: \`${CONFIG.server.port}\`
🤖 Bot Name: \`${CONFIG.bot.username}\`

📚 استخدم /help لعرض جميع الأوامر`;

  telegramBot.sendMessage(chatId, welcomeText, { parse_mode: 'Markdown' });
});

// Help Command
telegramBot.onText(/\/help/, (msg) => {
  const helpText = `📖 *قائمة الأوامر:*

🎮 *التحكم الأساسي:*
/startbot - تشغيل البوت
/stopbot - إيقاف البوت
/restart - إعادة تشغيل البوت
/status - حالة البوت والإحصائيات

💬 *الشات والتحكم:*
/chat <رسالة> - إرسال رسالة للشات
/history - عرض آخر 20 رسالة
/move - بدء الحركة
/stopmove - إيقاف الحركة

📊 *المعلومات:*
/stats - إحصائيات مفصلة
/position - موقع البوت
/players - اللاعبين المتصلين
/health - الصحة والطعام

⚙️ *الإعدادات:*
/config - عرض الإعدادات
/notifications - تفعيل/تعطيل الإشعارات
/ping - اختبار البوت`;

  telegramBot.sendMessage(msg.chat.id, helpText, { parse_mode: 'Markdown' });
});

// Start Bot
telegramBot.onText(/\/startbot/, async (msg) => {
  if (!isAdmin(msg.from.id)) {
    return telegramBot.sendMessage(msg.chat.id, '⛔ ليس لديك صلاحية!');
  }
  
  telegramBot.sendMessage(msg.chat.id, '⏳ *جاري تشغيل البوت...*', { parse_mode: 'Markdown' });
  const result = await controller.startBot();
  telegramBot.sendMessage(msg.chat.id, result.message, { parse_mode: 'Markdown' });
});

// Stop Bot
telegramBot.onText(/\/stopbot/, (msg) => {
  if (!isAdmin(msg.from.id)) {
    return telegramBot.sendMessage(msg.chat.id, '⛔ ليس لديك صلاحية!');
  }
  
  const result = controller.stopBot();
  telegramBot.sendMessage(msg.chat.id, result.message, { parse_mode: 'Markdown' });
});

// Restart Bot
telegramBot.onText(/\/restart/, async (msg) => {
  if (!isAdmin(msg.from.id)) {
    return telegramBot.sendMessage(msg.chat.id, '⛔ ليس لديك صلاحية!');
  }
  
  telegramBot.sendMessage(msg.chat.id, '⏳ *جاري إعادة التشغيل...*', { parse_mode: 'Markdown' });
  const result = await controller.restartBot();
  telegramBot.sendMessage(msg.chat.id, result.message, { parse_mode: 'Markdown' });
});

// Status
telegramBot.onText(/\/status|\/stats/, (msg) => {
  const status = controller.getStatus();
  telegramBot.sendMessage(msg.chat.id, status, { parse_mode: 'Markdown' });
});

// Chat
telegramBot.onText(/\/chat (.+)/, (msg, match) => {
  if (!isAdmin(msg.from.id)) {
    return telegramBot.sendMessage(msg.chat.id, '⛔ ليس لديك صلاحية!');
  }
  
  const message = match[1];
  const result = controller.sendChatMessage(message);
  telegramBot.sendMessage(msg.chat.id, result.message, { parse_mode: 'Markdown' });
});

// History
telegramBot.onText(/\/history/, (msg) => {
  const history = controller.getChatHistory();
  telegramBot.sendMessage(msg.chat.id, history, { parse_mode: 'Markdown' });
});

// Move
telegramBot.onText(/\/move/, (msg) => {
  if (!isAdmin(msg.from.id)) {
    return telegramBot.sendMessage(msg.chat.id, '⛔ ليس لديك صلاحية!');
  }
  
  if (!controller.bot || !controller.isRunning) {
    return telegramBot.sendMessage(msg.chat.id, '❌ البوت غير متصل!');
  }
  
  controller.bot.setControlState('forward', true);
  controller.bot.setControlState('sprint', true);
  telegramBot.sendMessage(msg.chat.id, '✅ *البوت بدأ الحركة!*', { parse_mode: 'Markdown' });
});

// Stop Move
telegramBot.onText(/\/stopmove/, (msg) => {
  if (!isAdmin(msg.from.id)) {
    return telegramBot.sendMessage(msg.chat.id, '⛔ ليس لديك صلاحية!');
  }
  
  if (!controller.bot || !controller.isRunning) {
    return telegramBot.sendMessage(msg.chat.id, '❌ البوت غير متصل!');
  }
  
  controller.bot.clearControlStates();
  telegramBot.sendMessage(msg.chat.id, '✅ *تم إيقاف الحركة!*', { parse_mode: 'Markdown' });
});

// Position
telegramBot.onText(/\/position|\/pos/, (msg) => {
  if (!controller.bot || !controller.isRunning) {
    return telegramBot.sendMessage(msg.chat.id, '❌ البوت غير متصل!');
  }
  
  const pos = controller.bot.entity.position;
  const posText = `📍 *موقع البوت:*

X: \`${pos.x.toFixed(2)}\`
Y: \`${pos.y.toFixed(2)}\`
Z: \`${pos.z.toFixed(2)}\`

🧭 Coordinates: \`${Math.floor(pos.x)}, ${Math.floor(pos.y)}, ${Math.floor(pos.z)}\``;

  telegramBot.sendMessage(msg.chat.id, posText, { parse_mode: 'Markdown' });
});

// Health
telegramBot.onText(/\/health/, (msg) => {
  if (!controller.bot || !controller.isRunning) {
    return telegramBot.sendMessage(msg.chat.id, '❌ البوت غير متصل!');
  }
  
  const health = controller.bot.health || 0;
  const food = controller.bot.food || 0;
  
  const healthBar = '❤️'.repeat(Math.floor(health / 2)) + '🖤'.repeat(Math.floor((20 - health) / 2));
  const foodBar = '🍖'.repeat(Math.floor(food / 2)) + '⬛'.repeat(Math.floor((20 - food) / 2));
  
  const healthText = `💚 *حالة البوت:*

${healthBar}
💚 Health: ${health}/20

${foodBar}
🍖 Food: ${food}/20`;

  telegramBot.sendMessage(msg.chat.id, healthText, { parse_mode: 'Markdown' });
});

// Players
telegramBot.onText(/\/players/, (msg) => {
  if (!controller.bot || !controller.isRunning) {
    return telegramBot.sendMessage(msg.chat.id, '❌ البوت غير متصل!');
  }
  
  const players = Object.keys(controller.bot.players || {}).filter(p => p !== controller.bot.username);
  
  let playersText;
  if (players.length > 0) {
    playersText = `👥 *اللاعبين المتصلين (${players.length}):*\n\n` + players.map(p => `• \`${p}\``).join('\n');
  } else {
    playersText = '👥 *لا يوجد لاعبين متصلين حالياً*';
  }
  
  telegramBot.sendMessage(msg.chat.id, playersText, { parse_mode: 'Markdown' });
});

// Config
telegramBot.onText(/\/config/, (msg) => {
  const configText = `⚙️ *الإعدادات الحالية:*

🌐 *السيرفر:*
Host: \`${CONFIG.server.host}\`
Port: \`${CONFIG.server.port}\`
Version: \`${CONFIG.server.version}\`

🤖 *البوت:*
Name: \`${CONFIG.bot.username}\`
Auto-Reconnect: ${CONFIG.bot.autoReconnect ? '✅ مفعّل' : '❌ معطّل'}
Reconnect Delay: ${CONFIG.bot.reconnectDelay / 1000}s
Max Reconnects: ${CONFIG.bot.maxReconnectAttempts}

🔔 *الإشعارات:*
Status: ${controller.notificationChats.has(msg.chat.id) ? '✅ مفعّلة' : '❌ معطّلة'}
Active Chats: ${controller.notificationChats.size}`;

  telegramBot.sendMessage(msg.chat.id, configText, { parse_mode: 'Markdown' });
});

// Notifications Toggle
telegramBot.onText(/\/notifications/, (msg) => {
  const chatId = msg.chat.id;
  
  if (controller.notificationChats.has(chatId)) {
    controller.notificationChats.delete(chatId);
    telegramBot.sendMessage(chatId, '🔕 *تم تعطيل الإشعارات*', { parse_mode: 'Markdown' });
  } else {
    controller.notificationChats.add(chatId);
    telegramBot.sendMessage(chatId, '🔔 *تم تفعيل الإشعارات*', { parse_mode: 'Markdown' });
  }
});

// Ping
telegramBot.onText(/\/ping/, (msg) => {
  telegramBot.sendMessage(msg.chat.id, '🏓 *Pong!*\n\n✅ البوت يعمل بشكل صحيح', { parse_mode: 'Markdown' });
});

// ═══════════════════════════════════════════════════════
// 🌐 Express Web Server
// ═══════════════════════════════════════════════════════

app.get('/', (req, res) => {
  const statusColor = controller.isRunning ? 'green' : 'red';
  const statusText = controller.isRunning ? 'Online ✅' : 'Offline ❌';
  const uptime = controller.getUptime();

  res.send(`
    <!DOCTYPE html>
    <html>
      <head>
        <title>Minecraft Bot Status</title>
        <meta http-equiv="refresh" content="30">
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <style>
          * { margin: 0; padding: 0; box-sizing: border-box; }
          body {
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: white;
            min-height: 100vh;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 20px;
          }
          .container {
            background: rgba(255, 255, 255, 0.1);
            backdrop-filter: blur(10px);
            border-radius: 20px;
            padding: 40px;
            max-width: 600px;
            width: 100%;
            box-shadow: 0 8px 32px rgba(31, 38, 135, 0.37);
          }
          h1 {
            font-size: 2.5em;
            margin-bottom: 20px;
            text-align: center;
          }
          .status {
            color: ${statusColor};
            font-size: 2em;
            margin: 20px 0;
            font-weight: bold;
            text-align: center;
          }
          .info {
            background: rgba(255, 255, 255, 0.1);
            border-radius: 10px;
            padding: 20px;
            margin: 20px 0;
          }
          .info-item {
            margin: 10px 0;
            font-size: 1.1em;
            display: flex;
            justify-content: space-between;
            padding: 8px 0;
            border-bottom: 1px solid rgba(255, 255, 255, 0.1);
          }
          .info-item:last-child {
            border-bottom: none;
          }
          .label { font-weight: bold; }
          .value { text-align: right; }
          .footer {
            margin-top: 30px;
            text-align: center;
            font-size: 0.9em;
            opacity: 0.8;
          }
          .footer p { margin: 5px 0; }
        </style>
      </head>
      <body>
        <div class="container">
          <h1>🤖 Minecraft Bot Controller</h1>
          <div class="status">${statusText}</div>
          
          <div class="info">
            <div class="info-item">
              <span class="label">🌐 Server:</span>
              <span class="value">${CONFIG.server.host}:${CONFIG.server.port}</span>
            </div>
            <div class="info-item">
              <span class="label">🤖 Bot Name:</span>
              <span class="value">${CONFIG.bot.username}</span>
            </div>
            <div class="info-item">
              <span class="label">⏱️ Uptime:</span>
              <span class="value">${uptime}</span>
            </div>
            <div class="info-item">
              <span class="label">💬 Messages Sent:</span>
              <span class="value">${controller.stats.messagesSent}</span>
            </div>
            <div class="info-item">
              <span class="label">📨 Messages Received:</span>
              <span class="value">${controller.stats.messagesReceived}</span>
            </div>
            <div class="info-item">
              <span class="label">💀 Deaths:</span>
              <span class="value">${controller.stats.deaths}</span>
            </div>
            <div class="info-item">
              <span class="label">🔄 Reconnects:</span>
              <span class="value">${controller.stats.reconnects}</span>
            </div>
          </div>
          
          <div class="footer">
            <p>📱 Send /start to your Telegram bot</p>
            <p>🔄 Auto-refresh every 30 seconds</p>
            <p>v4.0 Node.js Edition</p>
          </div>
        </div>
      </body>
    </html>
  `);
});

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    bot_running: controller.isRunning,
    uptime: controller.stats.startTime ? Date.now() - controller.stats.startTime : 0,
    reconnect_attempts: controller.reconnectAttempts
  });
});

// Webhook endpoint
if (CONFIG.app.webhookUrl) {
  app.post(`/bot${CONFIG.telegram.botToken}`, (req, res) => {
    telegramBot.processUpdate(req.body);
    res.sendStatus(200);
  });
}

// ═══════════════════════════════════════════════════════
// 🚀 Start Application
// ═══════════════════════════════════════════════════════

async function startApp() {
  console.log('═'.repeat(60));
  console.log('🤖 Minecraft Bot Controller v4.0 - Node.js');
  console.log('═'.repeat(60));
  console.log(`📡 Server: ${CONFIG.server.host}:${CONFIG.server.port}`);
  console.log(`🤖 Bot Username: ${CONFIG.bot.username}`);
  console.log(`👥 Admin IDs: ${CONFIG.telegram.adminIds.join(', ')}`);
  console.log(`🔄 Auto-Reconnect: ${CONFIG.bot.autoReconnect ? '✅ Enabled' : '❌ Disabled'}`);
  console.log(`⏱️  Reconnect Delay: ${CONFIG.bot.reconnectDelay / 1000}s`);
  console.log(`🔢 Max Reconnects: ${CONFIG.bot.maxReconnectAttempts}`);
  console.log('═'.repeat(60));

  // Setup webhook if URL provided
  if (CONFIG.app.webhookUrl) {
    try {
      await telegramBot.setWebHook(`${CONFIG.app.webhookUrl}/bot${CONFIG.telegram.botToken}`);
      console.log('✅ Webhook set successfully!');
      console.log(`📡 Webhook URL: ${CONFIG.app.webhookUrl}`);
    } catch (err) {
      console.error('❌ Webhook setup failed:', err.message);
      console.log('⚠️  Using polling mode instead');
    }
  } else {
    console.log('🔄 Using polling mode (no webhook URL provided)');
  }

  // Start Express server
  app.listen(CONFIG.app.port, '0.0.0.0', () => {
    console.log(`🌐 Web server running on port ${CONFIG.app.port}`);
    console.log('💬 Bot is ready! Send /start in Telegram');
    console.log('═'.repeat(60));
  });

  // Auto-start bot if configured
  if (process.env.AUTO_START === 'true') {
    console.log('\n🚀 Auto-starting Minecraft bot...\n');
    setTimeout(() => {
      controller.startBot();
    }, 3000);
  }
}

// ═══════════════════════════════════════════════════════
// 🛡️ Error Handling
// ═══════════════════════════════════════════════════════

process.on('uncaughtException', (err) => {
  console.error('❌ Uncaught Exception:', err);
});

process.on('unhandledRejection', (err) => {
  console.error('❌ Unhandled Rejection:', err);
});

process.on('SIGINT', () => {
  console.log('\n\n🛑 Shutting down...');
  controller.stopBot();
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('\n\n🛑 Shutting down...');
  controller.stopBot();
  process.exit(0);
});

// ═══════════════════════════════════════════════════════
// 🎬 Run Application
// ═══════════════════════════════════════════════════════

startApp().catch(err => {
  console.error('❌ Fatal error:', err);
  process.exit(1);
});