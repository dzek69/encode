import js from "@eslint/js";
import globals from "globals";

export default [
    { ignores: ["docs/**", ".husky/**"] },
    js.configs.recommended,
    {
        files: ["**/*.mjs"],
        languageOptions: { globals: globals.node },
        linterOptions: { reportUnusedDisableDirectives: "error" },
    },
];
