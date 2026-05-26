const CONFIG = window.LIFE_JOURNAL_CONFIG || {};
const VAULT_ID = CONFIG.vaultId || "main";
const KEY_ITERATIONS = 150000;
const IMAGE_MAX_SIZE = 1400;
const IMAGE_QUALITY = 0.82;

const els = {
  lockScreen: document.querySelector("#lockScreen"),
  journalApp: document.querySelector("#journalApp"),
  lockHint: document.querySelector("#lockHint"),
  passwordForm: document.querySelector("#passwordForm"),
  passwordInput: document.querySelector("#passwordInput"),
  passwordMessage: document.querySelector("#passwordMessage"),
  lockButton: document.querySelector("#lockButton"),
  newEntryButton: document.querySelector("#newEntryButton"),
  searchInput: document.querySelector("#searchInput"),
  entryList: document.querySelector("#entryList"),
  entryTitle: document.querySelector("#entryTitle"),
  entryBody: document.querySelector("#entryBody"),
  imageInput: document.querySelector("#imageInput"),
  imagePreview: document.querySelector("#imagePreview"),
  syncButton: document.querySelector("#syncButton"),
  saveButton: document.querySelector("#saveButton"),
  deleteButton: document.querySelector("#deleteButton"),
  saveStatus: document.querySelector("#saveStatus"),
};

let entries = [];
let currentEntryId = null;
let currentImages = [];
let cryptoKey = null;
let ownerKey = null;

init();

function init() {
  configurePasswordScreen();
  bindEvents();

  if (!isConfigured()) {
    showPasswordMessage("还没有配置云端数据库，请先填写 config.js 里的 Supabase 地址和公钥。");
    els.passwordInput.disabled = true;
  }
}

function bindEvents() {
  els.passwordForm.addEventListener("submit", handlePasswordSubmit);
  els.lockButton.addEventListener("click", lockApp);
  els.newEntryButton.addEventListener("click", createDraft);
  els.searchInput.addEventListener("input", renderEntryList);
  els.syncButton.addEventListener("click", syncEntries);
  els.saveButton.addEventListener("click", saveCurrentEntry);
  els.deleteButton.addEventListener("click", deleteCurrentEntry);
  els.imageInput.addEventListener("change", handleImageUpload);
}

function configurePasswordScreen() {
  els.lockHint.textContent = "输入你的云端密码。第一次进入会用它创建私密记录本。";
  els.passwordInput.value = "";
  els.passwordInput.autocomplete = "current-password";
  els.passwordInput.focus();
}

async function handlePasswordSubmit(event) {
  event.preventDefault();
  const password = els.passwordInput.value.trim();

  if (!isConfigured()) {
    showPasswordMessage("请先完成 config.js 配置。");
    return;
  }

  if (!crypto.subtle) {
    showPasswordMessage("当前浏览器不支持本地加密，请换用新版 Chrome、Edge、Safari 或 Firefox。");
    return;
  }

  if (password.length < 8) {
    showPasswordMessage("云端同步建议密码至少 8 个字符。");
    return;
  }

  showPasswordMessage("正在连接云端记录本...");
  try {
    let vault = await getVault();
    if (!vault) {
      vault = await createVault(password);
    }

    const inputHash = await hashPassword(password, vault.verifier_salt);
    if (inputHash !== vault.verifier_hash) {
      showPasswordMessage("密码不正确，请再试一次。");
      return;
    }

    cryptoKey = await deriveEncryptionKey(password, vault.salt);
    ownerKey = await hashPassword(password, `owner:${vault.salt}:${VAULT_ID}`);
    await unlockApp();
  } catch (error) {
    showPasswordMessage(`连接失败：${error.message}`);
  }
}

async function createVault(password) {
  const vault = {
    id: VAULT_ID,
    salt: randomBytesBase64(16),
    verifier_salt: randomBytesBase64(16),
    verifier_hash: "",
  };
  vault.verifier_hash = await hashPassword(password, vault.verifier_salt);
  await supabaseRequest("life_journal_vaults", {
    method: "POST",
    body: vault,
    prefer: "return=representation",
  });
  return vault;
}

async function unlockApp() {
  els.lockScreen.classList.add("hidden");
  els.journalApp.classList.remove("hidden");
  showPasswordMessage("");
  await loadEntries();
  if (entries.length > 0) {
    selectEntry(entries[0].id);
  } else {
    createDraft();
  }
}

function lockApp() {
  cryptoKey = null;
  ownerKey = null;
  entries = [];
  currentEntryId = null;
  currentImages = [];
  els.journalApp.classList.add("hidden");
  els.lockScreen.classList.remove("hidden");
  configurePasswordScreen();
}

async function loadEntries() {
  setSaveStatus("正在同步...");
  const storedEntries = await supabaseRequest(
    `life_journal_entries?vault_id=eq.${encodeURIComponent(VAULT_ID)}&owner_key=eq.${encodeURIComponent(
      ownerKey,
    )}&select=*&order=updated_at_ms.desc`,
  );

  entries = [];
  for (const storedEntry of storedEntries) {
    try {
      entries.push(await decryptStoredEntry(storedEntry));
    } catch {
      setSaveStatus("有记录无法解密，可能不是用当前密码保存的。", true);
    }
  }
  renderEntryList();
}

async function syncEntries() {
  if (!cryptoKey || !ownerKey) return;

  try {
    await loadEntries();
    if (currentEntryId && entries.some((entry) => entry.id === currentEntryId)) {
      selectEntry(currentEntryId);
    } else if (entries.length > 0) {
      selectEntry(entries[0].id);
    } else {
      createDraft();
    }
    setSaveStatus("已同步最新内容。");
  } catch (error) {
    setSaveStatus(`同步失败：${error.message}`, true);
  }
}

async function saveCurrentEntry() {
  const title = els.entryTitle.value.trim() || "未命名记录";
  const body = els.entryBody.value.trim();

  if (!body && currentImages.length === 0) {
    setSaveStatus("写点文字或插入图片后再保存。", true);
    return;
  }

  setSaveStatus("正在保存到云端...");
  try {
    const now = Date.now();
    const existing = entries.find((entry) => entry.id === currentEntryId);
    const entry = {
      id: currentEntryId || crypto.randomUUID(),
      title,
      body,
      images: currentImages,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
    };
    const encryptedEntry = await encryptEntryPayload(entry);

    if (existing) {
      await supabaseRequest(`life_journal_entries?id=eq.${encodeURIComponent(entry.id)}`, {
        method: "PATCH",
        body: encryptedEntry,
      });
    } else {
      await supabaseRequest("life_journal_entries", {
        method: "POST",
        body: encryptedEntry,
      });
    }

    currentEntryId = entry.id;
    await loadEntries();
    selectEntry(entry.id);
    setSaveStatus("已保存并同步。");
  } catch (error) {
    setSaveStatus(`保存失败：${error.message}`, true);
  }
}

async function deleteCurrentEntry() {
  if (!currentEntryId) return;
  const entry = entries.find((item) => item.id === currentEntryId);
  const ok = confirm(`确定删除「${entry?.title || "这篇记录"}」吗？`);
  if (!ok) return;

  setSaveStatus("正在删除...");
  try {
    await supabaseRequest(
      `life_journal_entries?id=eq.${encodeURIComponent(currentEntryId)}&owner_key=eq.${encodeURIComponent(ownerKey)}`,
      { method: "DELETE" },
    );
    currentEntryId = null;
    currentImages = [];
    await loadEntries();
    if (entries.length > 0) {
      selectEntry(entries[0].id);
    } else {
      createDraft();
    }
    setSaveStatus("已删除并同步。");
  } catch (error) {
    setSaveStatus(`删除失败：${error.message}`, true);
  }
}

function renderEntryList() {
  const query = els.searchInput.value.trim().toLowerCase();
  const filtered = entries.filter((entry) => {
    const haystack = `${entry.title} ${entry.body}`.toLowerCase();
    return haystack.includes(query);
  });

  if (filtered.length === 0) {
    els.entryList.innerHTML = '<p class="empty-list">还没有匹配的记录。</p>';
    return;
  }

  els.entryList.innerHTML = "";
  for (const entry of filtered) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `entry-card${entry.id === currentEntryId ? " active" : ""}`;
    button.innerHTML = `
      <span class="entry-card-title">${escapeHtml(entry.title || "未命名记录")}</span>
      <span class="entry-card-meta">${formatDate(entry.updatedAt)} · ${entry.images.length} 张图片</span>
    `;
    button.addEventListener("click", () => selectEntry(entry.id));
    els.entryList.append(button);
  }
}

function createDraft() {
  currentEntryId = null;
  currentImages = [];
  els.entryTitle.value = "";
  els.entryBody.value = "";
  els.imageInput.value = "";
  els.deleteButton.disabled = true;
  setSaveStatus("正在写一篇新记录。");
  renderImages();
  renderEntryList();
  els.entryTitle.focus();
}

function selectEntry(id) {
  const entry = entries.find((item) => item.id === id);
  if (!entry) return;

  currentEntryId = entry.id;
  currentImages = [...entry.images];
  els.entryTitle.value = entry.title;
  els.entryBody.value = entry.body;
  els.imageInput.value = "";
  els.deleteButton.disabled = false;
  setSaveStatus(`上次保存：${formatDate(entry.updatedAt)}`);
  renderImages();
  renderEntryList();
}

async function handleImageUpload(event) {
  const files = Array.from(event.target.files || []);
  if (files.length === 0) return;

  setSaveStatus("正在压缩并读取图片...");
  try {
    const images = await Promise.all(files.map(readFileAsCompressedImage));
    currentImages.push(...images);
    event.target.value = "";
    renderImages();
    setSaveStatus("图片已插入，记得保存。");
  } catch (error) {
    setSaveStatus(`图片读取失败：${error.message}`, true);
  }
}

function renderImages() {
  els.imagePreview.innerHTML = "";
  for (const image of currentImages) {
    const tile = document.createElement("div");
    tile.className = "image-tile";
    tile.innerHTML = `
      <img src="${image.dataUrl}" alt="${escapeHtml(image.name || "日记图片")}" />
      <button class="remove-image" type="button" title="移除图片">×</button>
    `;
    tile.querySelector("button").addEventListener("click", () => {
      currentImages = currentImages.filter((item) => item.id !== image.id);
      renderImages();
      setSaveStatus("图片已移除，记得保存。");
    });
    els.imagePreview.append(tile);
  }
}

async function getVault() {
  const vaults = await supabaseRequest(
    `life_journal_vaults?id=eq.${encodeURIComponent(VAULT_ID)}&select=id,salt,verifier_salt,verifier_hash`,
  );
  return vaults[0] || null;
}

async function supabaseRequest(path, options = {}) {
  const url = `${normalizeUrl(CONFIG.supabaseUrl)}/rest/v1/${path}`;
  const headers = {
    apikey: CONFIG.supabaseAnonKey,
    Authorization: `Bearer ${CONFIG.supabaseAnonKey}`,
    "Content-Type": "application/json",
  };

  if (ownerKey) {
    headers["x-life-journal-owner"] = ownerKey;
  }

  if (options.prefer) {
    headers.Prefer = options.prefer;
  }

  const response = await fetch(url, {
    method: options.method || "GET",
    headers,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || `${response.status} ${response.statusText}`);
  }

  if (response.status === 204) return null;
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function encryptEntryPayload(entry) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = JSON.stringify({
    title: entry.title,
    body: entry.body,
    images: entry.images,
  });
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    cryptoKey,
    new TextEncoder().encode(payload),
  );

  return {
    id: entry.id,
    vault_id: VAULT_ID,
    owner_key: ownerKey,
    created_at_ms: entry.createdAt,
    updated_at_ms: entry.updatedAt,
    iv: bytesToBase64(iv),
    data: bytesToBase64(new Uint8Array(encrypted)),
  };
}

async function decryptStoredEntry(storedEntry) {
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: base64ToBytes(storedEntry.iv) },
    cryptoKey,
    base64ToBytes(storedEntry.data),
  );
  const payload = JSON.parse(new TextDecoder().decode(decrypted));

  return {
    id: storedEntry.id,
    createdAt: storedEntry.created_at_ms,
    updatedAt: storedEntry.updated_at_ms,
    title: payload.title,
    body: payload.body,
    images: payload.images || [],
  };
}

async function hashPassword(password, salt) {
  const encoded = new TextEncoder().encode(`${salt}:${password}`);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function deriveEncryptionKey(password, salt) {
  const passwordKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );

  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: base64ToBytes(salt),
      iterations: KEY_ITERATIONS,
      hash: "SHA-256",
    },
    passwordKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

function readFileAsCompressedImage(file) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const reader = new FileReader();

    reader.onload = () => {
      image.onload = () => {
        const scale = Math.min(1, IMAGE_MAX_SIZE / Math.max(image.width, image.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext("2d");
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        resolve({
          id: crypto.randomUUID(),
          name: file.name,
          dataUrl: canvas.toDataURL("image/jpeg", IMAGE_QUALITY),
        });
      };
      image.onerror = () => reject(new Error("无法读取这张图片。"));
      image.src = reader.result;
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function isConfigured() {
  return Boolean(CONFIG.supabaseUrl && CONFIG.supabaseAnonKey);
}

function normalizeUrl(url) {
  return String(url).replace(/\/+$/, "");
}

function setSaveStatus(message, isError = false) {
  els.saveStatus.textContent = message;
  els.saveStatus.style.color = isError ? "var(--danger)" : "var(--muted)";
}

function showPasswordMessage(message) {
  els.passwordMessage.textContent = message;
}

function formatDate(timestamp) {
  return new Intl.DateTimeFormat("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function randomBytesBase64(length) {
  return bytesToBase64(crypto.getRandomValues(new Uint8Array(length)));
}

function bytesToBase64(bytes) {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
