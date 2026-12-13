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
  ActionRowBuilder, ButtonBuilder, ButtonStyle,
  ModalBuilder, TextInputBuilder, TextInputStyle
} = require('discord.js');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

// Global file to save accounts to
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
          
          // Save the FULL raw JSON to the file, exactly like the python script
          fs.appendFileSync(ACCOUNTS_FILE, JSON.stringify(result, null, 4) + ',\n');
          
          return {
            ok: true,
            accountId,
            playFabId,
            ticket,
            // Save the full raw result so we can output it later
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
  
  // 1. Spawn the UI Panel
  if (interaction.isChatInputCommand() && interaction.commandName === 'genui') {
    const embed = new EmbedBuilder()
      .setTitle('Account Generator')
      .setDescription('Click the button below to generate accounts.')
      .setColor(0x0099FF);

    const button = new ButtonBuilder()
      .setCustomId('open_gen_modal')
      .setLabel('Gen Accounts')
      .setStyle(ButtonStyle.Primary);

    const row = new ActionRowBuilder().addComponents(button);

    await interaction.reply({ embeds: [embed], components: [row] });
    return;
  }

  // 2. User clicks the button -> Show Modal asking for amount
  if (interaction.isButton() && interaction.customId === 'open_gen_modal') {
    const modal = new ModalBuilder()
      .setCustomId('gen_modal_submit')
      .setTitle('Generate Accounts');

    const amountInput = new TextInputBuilder()
      .setCustomId('amount_input')
      .setLabel('How many accounts? (1-20)')
      .setStyle(TextInputStyle.Short)
      .setMinLength(1)
      .setMaxLength(2)
      .setRequired(true)
      .setPlaceholder('e.g., 5');

    const firstActionRow = new ActionRowBuilder().addComponents(amountInput);
    modal.addComponents(firstActionRow);

    await interaction.showModal(modal);
    return;
  }

  // 3. User submits the Modal
  if (interaction.isModalSubmit() && interaction.customId === 'gen_modal_submit') {
    const amountStr = interaction.fields.getTextInputValue('amount_input');
    let amount = parseInt(amountStr);
    
    if (isNaN(amount) || amount < 1) amount = 1;
    if (amount > 20) amount = 20; // Cap at 20 to prevent abuse/timeouts

    await interaction.deferReply({ ephemeral: true });

    // Clear the file for this run
    fs.writeFileSync(ACCOUNTS_FILE, '');

    const results = [];
    for (let i = 0; i < amount; i++) {
      const id = generateRandomId();
      const r = await genAccount(id);
      results.push(r);
      await new Promise(resolve => setTimeout(resolve, 500)); // Small delay
    }

    const success = results.filter(r => r.ok).length;

    const embed = new EmbedBuilder()
      .setTitle('Generation Complete')
      .setColor(success > 0 ? 0x4ade80 : 0xf87171)
      .addFields(
        { name: 'Requested', value: `${amount}`, inline: true },
        { name: 'Success', value: `${success}`, inline: true },
        { name: 'Failed', value: `${amount - success}`, inline: true }
      )
      .setTimestamp();

    const files = [];
    if (success > 0 && fs.existsSync(ACCOUNTS_FILE)) {
      // Rename file for this specific user so they know it's theirs
      files.push(new AttachmentBuilder(ACCOUNTS_FILE, { name: `accounts_${interaction.user.username}.json` }));
    }

    await interaction.editReply({ embeds: [embed], files });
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
