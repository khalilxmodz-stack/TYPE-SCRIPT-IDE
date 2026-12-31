const MAX_HISTORY = 100;

export function createCommandHistory(storage, key = "ts-studio-terminal-history") {
  let items = [];
  let position = 0;
  let draft = "";

  try {
    const parsed = JSON.parse(storage?.getItem(key) || "[]");
    if (Array.isArray(parsed)) items = parsed.filter((item) => typeof item === "string").slice(-MAX_HISTORY);
  } catch {
    items = [];
  }

  function persist() {
    try { storage?.setItem(key, JSON.stringify(items)); } catch {}
  }

  return {
    get entries() { return [...items]; },
    push(value) {
      const command = String(value ?? "");
      if (!command.trim()) return;
      if (items.at(-1) !== command) {
        items.push(command);
        if (items.length > MAX_HISTORY) items = items.slice(-MAX_HISTORY);
        persist();
      }
      position = items.length;
      draft = "";
    },
    previous(currentValue = "") {
      if (!items.length) return String(currentValue ?? "");
      if (position === items.length) draft = String(currentValue ?? "");
      position = Math.max(0, position - 1);
      return items[position];
    },
    next() {
      if (position >= items.length) return draft;
      position += 1;
      return position === items.length ? draft : items[position];
    },
    reset() {
      position = items.length;
      draft = "";
    }
  };
}

export function tokenizeTerminalCommand(input) {
  const source = String(input ?? "").trim();
  if (!source) return [];
  const tokens = [];
  const pattern = /"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^\s]+)/g;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    tokens.push((match[1] ?? match[2] ?? match[3] ?? "").replace(/\\(["'\\])/g, "$1"));
  }
  return tokens;
}
