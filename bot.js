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
            raw: result
          };
        }
        return { ok: false, summary: `[FAILED] ID: ${accountId} | No ticket in response.` };
      } else if (res.status === 429) {
        const wait = (attempt + 1) * 3000;
        await new Promise(r => setTimeout(r, wait));
        continue;
      } else {
        return { ok: false, summary: `[FAILED] ID: ${accountId} | HTTP ${res.status}` };
      }
    } catch (err) {
      if (attempt === maxRetries - 1) {
        return { ok: false, summary: `[ERROR] ID: ${accountId} | ${err.message}` };
      }
      await new Promise(r => setTimeout(r, 2000));
    }
  }
  return { ok: false, summary: `[FAILED] ID: ${accountId} | Max retries (rate limited).` };
}

const commands = [
  new SlashCommandBuilder()
    .setName('genui')
    .setDescription('Spawns the account generator panel')
    .setDefaultMemberPermissions(0)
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
  
  // 1. Spawn the UI Panel
  if (interaction.isChatInputCommand() && interaction.commandName === 'genui') {
    const embed = new EmbedBuilder()
      .setTitle('Account Generator')
      .setDescription('Click the button below to instantly generate a new account.')
      .setColor(0x0099FF);

    const button = new ButtonBuilder()
      .setCustomId('generate_acc')
      .setLabel('Gen Account')
      .setStyle(ButtonStyle.Primary);

    const row = new ActionRowBuilder().addComponents(button);

    await interaction.reply({ embeds: [embed], components: [row] });
    return;
  }

  // 2. Handle the button click (No Modal, just instant generation)
  if (interaction.isButton() && interaction.customId === 'generate_acc') {
    // Acknowledge the click INSTANTLY so it doesn't time out
    await interaction.deferReply({ ephemeral: true });

    fs.writeFileSync(ACCOUNTS_FILE, '');

    // Generate only 1 account per click
    const id = generateRandomId();
    const r = await genAccount(id);

    if (r.ok) {
      // Create the file specifically for this one account
      const accountData = JSON.stringify(r.raw, null, 4);
      const buffer = Buffer.from(accountData, 'utf-8');
      const attachment = new AttachmentBuilder(buffer, { name: `account_${r.accountId}.json` });

      const embed = new EmbedBuilder()
        .setTitle('Account Generated Successfully')
        .setColor(0x4ade80)
        .addFields(
          { name: 'PlayFab ID', value: r.playFabId, inline: true },
          { name: 'Session Ticket', value: `\`${r.ticket.substring(0, 30)}...\`` }
        )
        .setFooter({ text: 'Full details in the attached JSON file.' })
        .setTimestamp();

      await interaction.editReply({ embeds: [embed], files: [attachment] });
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
