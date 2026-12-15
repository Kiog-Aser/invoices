import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../config.js";
import { Store } from "../store.js";

export function fresh() {
  const dir = mkdtempSync(join(tmpdir(), "duly-"));
  const config = { ...loadConfig({ DULY_DATA_DIR: dir }), dataDir: dir };
  const store = new Store(join(dir, "duly.db"));
  store.updateBusiness({ name: "Northwind Studio", email: "hello@northwind.studio", currency: "USD" });
  return { dir, config, store };
}
