/**
 * The user manuals (Help › User manual): one HTML manual per language (<code>.html, with images/ and
 * fonts/; older installations: the PDF), in `[app] manual_dir`. The program fills in its name, logo,
 * exe / INI name and NATS topic when it serves one.
 * Keep in step with MANUALS in src-tauri/src/manual.rs (checked by a unit test).
 */
export interface Manual {
  /** Language code, also the URL segment: /api/manual/<code>. */
  code: string;
  /** Language name in its own language, as shown in the menu. */
  label: string;
  /** The same in English (menu hint). */
  english: string;
  file: string;
}

export const MANUALS: readonly Manual[] = [
  { code: "en", label: "English", english: "English", file: "Vision_Studio_User_Manual_EN.pdf" },
  { code: "zh-CN", label: "简体中文", english: "Simplified Chinese", file: "Vision_Studio_User_Manual_ZH-CN.pdf" },
  { code: "de", label: "Deutsch", english: "German", file: "Vision_Studio_Benutzerhandbuch_DE.pdf" },
  { code: "pt-BR", label: "Português (Brasil)", english: "Brazilian Portuguese", file: "Vision_Studio_Manual_do_Usuario_PT-BR.pdf" },
  { code: "es-MX", label: "Español (México)", english: "Mexican Spanish", file: "Vision_Studio_Manual_de_Usuario_ES-MX.pdf" },
];

export const manualFor = (code: string): Manual | undefined => MANUALS.find((m) => m.code === code);
