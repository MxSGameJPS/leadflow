import os from "node:os";
import path from "node:path";

// Resolve machine-local directories only at runtime, outside static file tracing.
// Resolver directorios locales solo en ejecución, fuera del rastreo estático.
// Resolver diretórios locais apenas em execução, fora do rastreamento estático.
export function runtimeHomeDirectory() {
  return Reflect.apply(os.homedir, os, []);
}

export function runtimeAppDataDirectory() {
  return Reflect.get(process.env, "APPDATA") || path.join(runtimeHomeDirectory(), "AppData", "Roaming");
}
