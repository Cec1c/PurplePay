import { readFileSync, readdirSync } from "node:fs";
import { relative, sep } from "node:path";

const read = (path: string) =>
  readFileSync(path, "utf8").replaceAll("\r\n", "\n");
const lock = () => JSON.parse(read("package-lock.json")).packages;
const required = [
  "react",
  "react-dom",
  "scheduler",
  "lucide-react",
  "matter-js",
  "qrcode",
  "react-markdown",
  "remark-gfm",
  "@fontsource-variable/plus-jakarta-sans",
].map((name) => "node_modules/" + name);

// Include CSS-only fonts and the demo QR encoder in both distributions.
// For transitive JS dependencies use Rollup's rendered module graph, including
// nested installs, rather than guessing from the top-level manifest.
export function licenseText(modules: Iterable<string>) {
  const packages = lock(),
    paths = new Set(required);
  for (const id of modules) {
    if (!id.includes("node_modules/") || id.startsWith("\0")) continue;
    const path = relative(process.cwd(), id.split("?")[0]).split(sep).join("/");
    const dir = path.match(/^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//)?.[1];
    if (!dir || !packages[dir])
      throw new Error("Unresolved dependency in frontend bundle");
    paths.add(dir);
  }
  return assemble([...paths].sort());
}

function assemble(paths: string[]) {
  const packages = lock();
  const sections = paths.map((dir) => {
    if (
      !/^node_modules\/(?:[\w@.-]+\/)*[\w.-]+$/.test(dir) ||
      !Object.hasOwn(packages, dir)
    )
      throw new Error("Unknown dependency");
    const { name, version } = JSON.parse(read(dir + "/package.json"));
    if (packages[dir].version !== version)
      throw new Error("Lockfile mismatch for " + dir);
    const files = readdirSync(dir)
      .filter((file) => /^(licen[cs]e|copying|notice)(\..*)?$/i.test(file))
      .sort();
    const text = files
      .map((file) => read(dir + "/" + file).trimEnd())
      .join("\n\n");
    if (text.length < 100) throw new Error("Missing license for " + dir);
    return "## " + name + "@" + version + " (" + dir + ")\n\n" + text;
  });
  return (
    [
      "PurplePay | Third-party licenses",
      ...sections,
      "## PerPay (Mashiro0619/PerPay)\n\n" +
        read("third-party/PerPay-LICENSE").trimEnd(),
    ].join("\n\n") + "\n"
  );
}

export function verifyLicenses(text: string) {
  const dirs = [...text.matchAll(/^## .+ \((node_modules\/[^)]+)\)$/gm)].map(
    (match) => match[1],
  );
  if (!required.every((dir) => dirs.includes(dir)) || text !== assemble(dirs))
    throw new Error("Incomplete or modified third-party licenses");
  return dirs.length;
}
