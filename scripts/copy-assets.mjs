// Copies non-TypeScript assets (the generated field reference) into dist/.
import { cpSync, mkdirSync } from "node:fs";

mkdirSync("dist/data", { recursive: true });
cpSync("src/data/fields.json", "dist/data/fields.json");
