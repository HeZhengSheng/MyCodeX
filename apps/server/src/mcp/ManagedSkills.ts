// @effect-diagnostics-next-line nodeBuiltinImport:off -- lstat distinguishes a managed directory from a link.
import * as NodeFSP from "node:fs/promises";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- The local file operations form a Promise boundary.
import * as NodePath from "node:path";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Temporary names are generated inside the file transaction.
import * as NodeCrypto from "node:crypto";
import { parse as parseYaml } from "yaml";

const manifest = "SKILL.md";
const maxFileBytes = 1_000_000;
const maxTotalBytes = 8_000_000;
const maxFiles = 100;

export interface ManagedSkill {
  readonly name: string;
  readonly description: string;
}

function validateSkillName(name: string): string {
  if (!/^[a-z][a-z0-9_-]{0,63}$/.test(name) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(name)) {
    throw new Error("Use a lowercase skill name with letters, digits, hyphens or underscores.");
  }
  return name;
}

function fileSegments(relative: string): ReadonlyArray<string> {
  const segments = relative.split("/");
  if (
    segments.length > 12 ||
    segments.some(
      (part) =>
        !part ||
        part === "." ||
        part === ".." ||
        /[<>:"\\|?*\x00-\x1f]|[. ]$/.test(part) ||
        /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part),
    )
  )
    throw new Error("Invalid skill file path.");
  return segments;
}

export function readSkillMetadata(contents: string): ManagedSkill {
  const yaml = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(contents)?.[1];
  const fields: unknown = yaml === undefined ? null : parseYaml(yaml);
  if (
    typeof fields !== "object" ||
    fields === null ||
    !("name" in fields) ||
    typeof fields.name !== "string" ||
    !("description" in fields) ||
    typeof fields.description !== "string" ||
    fields.description.trim() === ""
  ) {
    throw new Error("SKILL.md must have a name and description in its header.");
  }
  return { name: validateSkillName(fields.name), description: fields.description.trim() };
}

export async function entriesIfPresent(directory: string) {
  try {
    return await NodeFSP.readdir(directory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

async function readSmallFile(file: string) {
  const info = await NodeFSP.lstat(file);
  if (!info.isFile() || info.size > maxFileBytes)
    throw new Error("Invalid or oversized skill file.");
  return NodeFSP.readFile(file, "utf8");
}

export async function listManagedSkills(root: string): Promise<ReadonlyArray<ManagedSkill>> {
  return (
    await Promise.all(
      (await entriesIfPresent(root))
        .filter((entry) => entry.isDirectory())
        .map(async ({ name }) => {
          try {
            validateSkillName(name);
            const metadata = readSkillMetadata(
              await readSmallFile(NodePath.join(root, name, manifest)),
            );
            return metadata.name === name ? metadata : undefined;
          } catch {
            return undefined;
          }
        }),
    )
  )
    .filter((skill) => skill !== undefined)
    .toSorted((a, b) => a.name.localeCompare(b.name));
}

async function skillDirectory(root: string, name: string) {
  const directory = NodePath.join(root, validateSkillName(name));
  if (!(await NodeFSP.lstat(directory)).isDirectory())
    throw new Error("Skill directory unavailable.");
  return directory;
}

async function listSkillFiles(directory: string) {
  const files: string[] = [];
  let totalBytes = 0;
  async function walk(current: string, prefix: string) {
    for (const entry of await NodeFSP.readdir(current, { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const relative = prefix + entry.name;
      fileSegments(relative);
      const target = NodePath.join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(target, relative + "/");
      } else if (entry.isFile()) {
        totalBytes += (await NodeFSP.stat(target)).size;
        if (files.length >= maxFiles || totalBytes > maxTotalBytes)
          throw new Error("Skill folder is too large.");
        files.push(relative);
      }
    }
  }
  await walk(directory, "");
  return files.toSorted();
}

export async function readManagedSkill(root: string, name: string) {
  const directory = await skillDirectory(root, name);
  return {
    files: await listSkillFiles(directory),
    text: await readSmallFile(NodePath.join(directory, manifest)),
  };
}

function validateManifest(name: string, text: string) {
  if (Buffer.byteLength(text) > maxFileBytes || readSkillMetadata(text).name !== name) {
    throw new Error("SKILL.md must use the skill's saved name and fit within 1 MB.");
  }
}

export async function saveManagedSkill(root: string, name: string, text: string) {
  validateManifest(name, text);
  const directory = await skillDirectory(root, name);
  const temp = NodePath.join(directory, `.skill-${NodeCrypto.randomUUID()}.tmp`);
  await NodeFSP.writeFile(temp, text, { flag: "wx", mode: 0o600 });
  try {
    await NodeFSP.rename(temp, NodePath.join(directory, manifest));
  } finally {
    await NodeFSP.rm(temp, { force: true });
  }
}

export async function createManagedSkill(
  root: string,
  name: string,
  files: ReadonlyArray<{ readonly path: string; readonly contents: string | Uint8Array }>,
) {
  validateSkillName(name);
  const main = files.find((file) => file.path === manifest);
  if (!main) throw new Error("Select a folder containing SKILL.md.");
  validateManifest(
    name,
    typeof main.contents === "string" ? main.contents : new TextDecoder().decode(main.contents),
  );
  if (
    files.length > maxFiles ||
    files.reduce((total, file) => total + Buffer.byteLength(file.contents), 0) > maxTotalBytes
  ) {
    throw new Error("Skill folder is too large.");
  }
  await NodeFSP.mkdir(root, { recursive: true, mode: 0o700 });
  const destination = NodePath.join(root, name);
  if ((await entriesIfPresent(root)).some((entry) => entry.name.toLowerCase() === name)) {
    throw new Error("A skill with this name already exists.");
  }
  const staging = await NodeFSP.mkdtemp(NodePath.join(root, ".import-"));
  try {
    const names = new Set<string>();
    for (const file of files) {
      const segments = fileSegments(file.path);
      const normalized = file.path.toLowerCase();
      if (names.has(normalized)) throw new Error("The skill contains duplicate file paths.");
      names.add(normalized);
      const target = NodePath.join(staging, ...segments);
      await NodeFSP.mkdir(NodePath.dirname(target), { recursive: true });
      await NodeFSP.writeFile(target, file.contents, { flag: "wx", mode: 0o600 });
    }
    await NodeFSP.rename(staging, destination);
  } finally {
    await NodeFSP.rm(staging, { recursive: true, force: true });
  }
}

export async function importManagedSkill(root: string, name: string, directory: string) {
  const files = await listSkillFiles(directory);
  await createManagedSkill(
    root,
    name,
    await Promise.all(
      files.map(async (relative) => ({
        path: relative,
        contents: await NodeFSP.readFile(NodePath.join(directory, ...fileSegments(relative))),
      })),
    ),
  );
}

export async function deleteManagedSkill(root: string, name: string) {
  const directory = await skillDirectory(root, name);
  const trash = NodePath.join(root, `.deleted-${NodeCrypto.randomUUID()}`);
  await NodeFSP.rename(directory, trash);
  await NodeFSP.rm(trash, { recursive: true, force: true });
}

export { skillDirectory };
