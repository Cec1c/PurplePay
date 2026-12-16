import { readFileSync } from "node:fs";
import { verifyLicenses } from "./licenses.ts";

const count = verifyLicenses(
  readFileSync("dist/THIRD_PARTY_LICENSES.txt", "utf8"),
);
console.log("Verified license texts:", count, "locked packages + PerPay");
