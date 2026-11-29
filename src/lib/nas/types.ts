/** Tipe bersama modul NAS (pekerja menulis, web dan Asisten membaca). */

export type NasCategory = "foto" | "video" | "musik" | "dokumen" | "arsip" | "kode" | "lainnya";

const EXT: Record<Exclude<NasCategory, "lainnya">, string[]> = {
  foto: ["jpg", "jpeg", "png", "gif", "heic", "heif", "webp", "bmp", "tif", "tiff", "raw", "cr2", "cr3", "nef", "arw", "dng", "orf", "rw2", "svg"],
  video: ["mp4", "mov", "mkv", "avi", "wmv", "m4v", "3gp", "mts", "m2ts", "ts", "webm", "flv", "mpg", "mpeg", "vob"],
  musik: ["mp3", "flac", "wav", "aac", "m4a", "ogg", "wma", "alac", "aiff", "opus"],
  dokumen: ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "txt", "rtf", "csv", "md", "pages", "numbers", "key", "epub"],
  arsip: ["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "iso", "dmg", "img", "bak", "backup", "hbk"],
  kode: ["js", "ts", "tsx", "py", "java", "c", "cpp", "cs", "go", "rs", "php", "rb", "sh", "ps1", "json", "yml", "yaml", "xml", "html", "css", "sql", "ipynb"],
};
const BY_EXT = new Map<string, NasCategory>(Object.entries(EXT).flatMap(([cat, list]) => list.map((e) => [e, cat as NasCategory])));

export function extOf(name: string): string {
  const i = name.lastIndexOf(".");
  return i > 0 && i < name.length - 1 ? name.slice(i + 1).toLowerCase().slice(0, 12) : "";
}
export function categoryOf(name: string): NasCategory { return BY_EXT.get(extOf(name)) ?? "lainnya"; }

export const CATEGORY_LABEL: Record<NasCategory, string> = { foto: "Foto", video: "Video", musik: "Musik", dokumen: "Dokumen", arsip: "Arsip & backup", kode: "Kode", lainnya: "Lainnya" };

export type NasDisk = { id: string; model: string; type: string; status: string; ok: boolean; temp: number | null };
export type NasRaid = { name: string; status: string; ok: boolean; total: number | null; free: number | null };
export type NasHealth = {
  model: string; version: string; system_ok: boolean | null; temp: number | null; power_ok: boolean | null; fan_ok: boolean | null;
  upgrade: string | null; cpu: number | null; mem_total: number | null; mem_avail: number | null; disks: NasDisk[]; raids: NasRaid[];
};
export type NasContainer = {
  id: string; name: string; image: string; state: string; status: string; health: string | null; restarts: number;
  started_at: string | null; cpu: number | null; mem: number | null; mem_limit: number | null;
};
export type NasDocker = { version: string; containers: NasContainer[]; mem_total: number | null; cpus: number | null };
export type NasVolume = { mounts: string[]; total: number; free: number };
export type NasStorage = { volumes: NasVolume[] };
export type NasIndexStats = {
  started_at: string; finished_at: string; shares: Record<string, { files: number; bytes: number; errors: number }>;
  added: number; changed: number; removed: number; hashed: number; errors: string[];
};
export type NasStatusRow = { kind: "health" | "docker" | "storage" | "index"; data: unknown; error: string | null; checked_at: string };
