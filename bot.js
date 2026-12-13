require('dotenv').config();

// --- Render Web Service Fix ---
const http = require('http');
http.createServer((req, res) => {
  res.write("Bot is online!");
  res.end();
}).listen(process.env.PORT || 3000);
// ------------------------------

const {
  Client, GatewayIntentBits, REST, Routes,
  SlashCommandBuilder, EmbedBuilder, AttachmentBuilder
} = require('discord.js');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

const ACCOUNTS_FILE = path.join(__dirname, 'full_accounts.json');

function generateRandomId(length = 12) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  const bytes = crypto.randomBytes(length);
  for (let i = 0; i < length; i++) out += chars[bytes[i] % chars.length];
  return out;
}

async function genAccount(accountId) {
  const payload = {
    CustomId: accountId,
    AndroidDevice: 'Oculus Quest 3s',
    AndroidDeviceId: accountId,
    CreateAccount: true,
    InfoRequestParameters: {
      GetCharacterInventories: false,
      GetCharacterList: false,
      GetPlayerProfile: true,
      GetPlayerStatistics: false,
      GetTitleData: false,
      GetUserAccountInfo: false,
      GetUserData: true,
      GetUserInventory: false,
      GetUserReadOnlyData: false,
      GetUserVirtualCurrency: false
    },
    OS: 'Android OS 14 / API-34',
    TitleId: '11dd05'
  };

  const url =
    'https://18f10d.playfabapi.com/Client/LoginWithCustomID' +
    '?sdk=UnitySDK-2.206.241122&engine=2022.3.55f1&platform=Android';

  const maxRetries = 5;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15000)
      });

      if (res.status === 200) {
        const result = await res.json();
        if (result?.data?.SessionTicket) {
          const ticket = result.data.SessionTicket;
          const playFabId = result.data.PlayFabId || 'Unknown';
          fs.appendFileSync(ACCOUNTS_FILE, JSON.stringify(result, null, 4) + ',\n');
          return {
            ok: true,
            accountId,
            playFabId,
            ticket,
            summary: `[SUCCESS] ID: ${accountId} | PlayFabID: ${playFabId} | Ticket: ${ticket.slice(0, 20)}...`
          };
        }
        return { ok: false, accountId, summary: `[FAILED] ID: ${accountId} | No ticket in response.` };
      } else if (res.status === 429) {
        const wait = (attempt + 1) * 3000;
        await new Promise(r => setTimeout(r, wait));
        continue;
      } else {
        return { ok: false, accountId, summary: `[FAILED] ID: ${accountId} | HTTP ${res.status}` };
      }
    } catch (err) {
      if (attempt === maxRetries - 1) {
        return { ok: false, accountId, summary: `[ERROR] ID: ${accountId} | ${err.message}` };
      }
      await new Promise(r => setTimeout(r, 2000));
    }
  }
  return { ok: false, accountId, summary: `[FAILED] ID: ${accountId} | Max retries (rate limited).` };
}

// --- Slash command registration ---
const commands = [
  new SlashCommandBuilder()
    .setName('gen')
    .setDescription('Generate accounts')
    .setDefaultMemberPermissions(0) // <--- THIS MAKES IT PUBLIC FOR EVERYONE
    .addSubcommand(sub =>
      sub
        .setName('acc')
        .setDescription('Generate N accounts')
        .addIntegerOption(o =>
          o.setName('amount').setDescription('How many accounts (1-20)').setRequired(true).setMinValue(1).setMaxValue(20)
        )
    )
    .toJSON()
];

async function registerCommands() {
  const rest = new REST({ version: '10' }).setToken(TOKEN);
  try {
    console.log('Registering slash commands...');
    await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
    console.log('Slash commands registered.');
  } catch (err) {
    console.error('Failed to register commands:', err);
  }
}

client.once('ready', () => {
  console.log(`Logged in as ${client.user.tag}`);
});

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  if (interaction.commandName !== 'gen') return;

  const sub = interaction.options.getSubcommand();
  if (sub !== 'acc') return;

  const amount = interaction.options.getInteger('amount');
  await interaction.deferReply({ ephemeral: false });

  // Reset file for this run
  fs.writeFileSync(ACCOUNTS_FILE, '');

  const results = [];
  for (let i = 0; i < amount; i++) {
    const id = generateRandomId();
    const r = await genAccount(id);
    results.push(r);
    await new Promise(r => setTimeout(r, 500));
  }

  const success = results.filter(r => r.ok).length;
  const lines = results.map(r => r.summary);

  const embed = new EmbedBuilder()
    .setTitle('Account Generation Complete')
    .setColor(success > 0 ? 0x4ade80 : 0xf87171)
    .addFields(
      { name: 'Requested', value: `${amount}`, inline: true },
      { name: 'Success', value: `${success}`, inline: true },
      { name: 'Failed', value: `${amount - success}`, inline: true }
    )
    .setTimestamp();

  const files = [];
  if (success > 0 && fs.existsSync(ACCOUNTS_FILE)) {
    files.push(new AttachmentBuilder(ACCOUNTS_FILE, { name: 'full_accounts.json' }));
  }

  // Truncate summary if too long
  const summaryText = lines.join('\n').slice(0, 1000);
  embed.addFields({ name: 'Log', value: '```' + summaryText + '```' });

  await interaction.editReply({ embeds: [embed], files });
});

(async () => {
  if (!TOKEN || !CLIENT_ID) {
    console.error('Missing DISCORD_TOKEN or CLIENT_ID env var.');
    process.exit(1);
  }
  await registerCommands();
  client.login(TOKEN);
})();
