import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";

export interface PhotoMetadata {
  fileName: string;
  refId: string;
  gameModel: string;
  gameTitle: string;
  uploadTime: string;
  timestamp: number;
  fileSizeBytes: number;
  sha256: string;
  arrangeNum?: string;
  url?: string;
}

const GAME_TITLES: Record<string, string> = {
  KLP: "Love Plus Arcade Colorful Clip",
};

export function getGameTitleFromModel(model?: string): string {
  if (!model || model === "UNKNOWN") return "Unknown";
  const prefix = (model.split(":")[0] || model.substring(0, 3)).toUpperCase();
  return GAME_TITLES[prefix] || "Unknown";
}

export function isSafePathSegment(segment?: string): boolean {
  if (!segment || typeof segment !== "string") return false;
  const trimmed = segment.trim();
  if (!trimmed || trimmed === "." || trimmed === "..") return false;
  if (trimmed.includes("..") || trimmed.includes("/") || trimmed.includes("\\") || trimmed.includes("\0")) return false;
  return true;
}

function readJsonSafely<T = any>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, "utf-8");
    const clean = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
    return JSON.parse(clean) as T;
  } catch {
    return null;
  }
}

export function ensureDirectoryExists(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

export function savePhotoWithMetadata(
  baseDir: string,
  refId: string,
  fileName: string,
  photoBuffer: Buffer,
  extra?: { gameModel?: string; arrangeNum?: string }
): PhotoMetadata {
  const safeRefId = isSafePathSegment(refId) ? refId.trim() : "UNKNOWN";
  const safeFileName = path.basename(fileName);
  const userDir = path.join(baseDir, safeRefId);
  ensureDirectoryExists(userDir);

  const filePath = path.join(userDir, safeFileName);
  fs.writeFileSync(filePath, photoBuffer);

  const hash = crypto.createHash("sha256").update(photoBuffer).digest("hex");
  const now = new Date();
  const rawModel = extra?.gameModel || "UNKNOWN";
  const gameModel = rawModel.split(":")[0].toUpperCase();

  const metaToSave = {
    fileName: safeFileName,
    refId: safeRefId,
    gameModel,
    gameTitle: getGameTitleFromModel(gameModel),
    uploadTime: now.toISOString(),
    timestamp: now.getTime(),
    fileSizeBytes: photoBuffer.length,
    sha256: hash,
    arrangeNum: extra?.arrangeNum,
  };

  const metaPath = path.join(userDir, `${safeFileName}.json`);
  fs.writeFileSync(metaPath, JSON.stringify(metaToSave, null, 2), "utf-8");

  return {
    ...metaToSave,
    url: `/photos/${encodeURIComponent(safeRefId)}/${encodeURIComponent(safeFileName)}`,
  };
}

export function listAllPhotos(baseDir: string): PhotoMetadata[] {
  if (!fs.existsSync(baseDir)) return [];

  const photos: PhotoMetadata[] = [];
  const userDirs = fs.readdirSync(baseDir, { withFileTypes: true });

  for (const d of userDirs) {
    if (!d.isDirectory()) continue;
    const refId = d.name;
    const userDirPath = path.join(baseDir, refId);

    try {
      const files = fs.readdirSync(userDirPath);
      const imageFiles = files.filter((f) => {
        const lower = f.toLowerCase();
        return lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".png");
      });

      for (const img of imageFiles) {
        const jsonPath = path.join(userDirPath, `${img}.json`);
        const url = `/photos/${encodeURIComponent(refId)}/${encodeURIComponent(img)}`;

        const meta = readJsonSafely<PhotoMetadata>(jsonPath);
        if (meta) {
          const currentCode = (meta.gameModel || "UNKNOWN").split(":")[0].toUpperCase();
          if (meta.gameModel !== currentCode || !meta.gameTitle) {
            meta.gameModel = currentCode;
            meta.gameTitle = getGameTitleFromModel(currentCode);
            const { url: _ignoredUrl, ...metaToPersist } = meta;
            try {
              fs.writeFileSync(jsonPath, JSON.stringify(metaToPersist, null, 2), "utf-8");
            } catch {}
          }

          photos.push({ ...meta, url });
          continue;
        }

        const imgPath = path.join(userDirPath, img);
        const stat = fs.statSync(imgPath);
        photos.push({
          fileName: img,
          refId,
          gameModel: "UNKNOWN",
          gameTitle: getGameTitleFromModel("UNKNOWN"),
          uploadTime: stat.mtime.toISOString(),
          timestamp: stat.mtime.getTime(),
          fileSizeBytes: stat.size,
          sha256: "",
          url,
        });
      }
    } catch (err) {
      console.error(`[Metadata] Error reading directory ${userDirPath}:`, err);
    }
  }

  return photos.sort((a, b) => b.timestamp - a.timestamp);
}

export function deletePhoto(baseDir: string, refId: string, fileName: string): boolean {
  if (!isSafePathSegment(refId) || !isSafePathSegment(fileName)) {
    return false;
  }

  const resolvedBase = path.resolve(baseDir);
  const userDir = path.resolve(resolvedBase, refId);
  const imgPath = path.resolve(userDir, fileName);
  const jsonPath = path.resolve(userDir, `${fileName}.json`);

  if (!userDir.startsWith(resolvedBase + path.sep) || !imgPath.startsWith(userDir + path.sep)) {
    return false;
  }

  let deleted = false;
  if (fs.existsSync(imgPath)) {
    fs.unlinkSync(imgPath);
    deleted = true;
  }
  if (fs.existsSync(jsonPath)) {
    fs.unlinkSync(jsonPath);
  }

  if (deleted && fs.existsSync(userDir)) {
    try {
      if (fs.readdirSync(userDir).length === 0) {
        fs.rmdirSync(userDir);
      }
    } catch {}
  }

  return deleted;
}
