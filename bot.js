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
  SlashCommandBuilder, EmbedBuilder, AttachmentBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle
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
    .setName('genui')
    .setDescription('Spawns the account generator panel')
    .setDefaultMemberPermissions(0) // Allows everyone to use it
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
  // 1. Handle the /genui command to spawn the panel
  if (interaction.isChatInputCommand() && interaction.commandName === 'genui') {
    const embed = new EmbedBuilder()
      .setTitle('Account Generator')
      .setDescription('Click the button below to generate a new account.')
      .setColor(0x0099FF);

    const button = new ButtonBuilder()
      .setCustomId('generate_acc')
      .setLabel('Gen Account')
      .setStyle(ButtonStyle.Primary);

    const row = new ActionRowBuilder().addComponents(button);

    await interaction.reply({ embeds: [embed], components: [row] });
    return;
  }

  // 2. Handle the button click
  if (interaction.isButton() && interaction.customId === 'generate_acc') {
    // Acknowledge the click so Discord doesn't show "Interaction Failed"
    await interaction.deferReply({ ephemeral: true });

    // We only generate 1 account per click to keep it simple and fast
    const id = generateRandomId();
    const r = await genAccount(id);

    if (r.ok) {
      const embed = new EmbedBuilder()
        .setTitle('Account Generated')
        .setColor(0x4ade80)
        .addFields(
          { name: 'PlayFab ID', value: r.playFabId, inline: true },
          { name: 'Session Ticket', value: `\`${r.ticket}\`` }
        )
        .setTimestamp();

      const files = [];
      if (fs.existsSync(ACCOUNTS_FILE)) {
        // We only want to send the LATEST generated account file, not the whole history
        // So we create a temporary file with just the newest result for the attachment
        const tempFile = path.join(__dirname, 'latest_account.json');
        fs.writeFileSync(tempFile, JSON.stringify(r, null, 4));
        files.push(new AttachmentBuilder(tempFile, { name: 'account.json' }));
      }

      await interaction.editReply({ embeds: [embed], files });
      
      // Clean up the temp file
      if (fs.existsSync(path.join(__dirname, 'latest_account.json'))) {
          fs.unlinkSync(path.join(__dirname, 'latest_account.json'));
      }

    } else {
      const embed = new EmbedBuilder()
        .setTitle('Generation Failed')
        .setDescription(r.summary)
        .setColor(0xf87171);
      await interaction.editReply({ embeds: [embed] });
    }
  }
});

(async () => {
  if (!TOKEN || !CLIENT_ID) {
    console.error('Missing DISCORD_TOKEN or CLIENT_ID env var.');
    process.exit(1);
  }
  await registerCommands();
  client.login(TOKEN);
})();
