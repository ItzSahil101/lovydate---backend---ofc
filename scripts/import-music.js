const fs = require("node:fs");
const path = require("node:path");
const { uploadAudioFileToS3 } = require("../src/modules/media/media.service");

const root = path.resolve(__dirname, "..");
const downloads = path.join(process.env.USERPROFILE, "Downloads");
const catalogPath = path.join(root, "src/modules/music/catalog.json");

const tracks = [
  {
    file: "HoliznaCC0 - I Almost Understood.mp3",
    title: "I Almost Understood",
    artist: "HoliznaCC0",
    category: "lofi",
    tags: ["lofi", "chill", "relaxing"],
    sourceUrl: "https://nullrights.com/track/ma1gnmsvh6",
  },
  {
    file: "Eldritch Grim - The Leviathan.mp3",
    title: "The Leviathan",
    artist: "Eldritch Grim",
    category: "cinematic",
    tags: ["orchestral", "cinematic", "epic"],
    sourceUrl: "https://nullrights.com/track/lwlie1i9jy",
  },
  {
    file: "Pro Sensory - December Festival.mp3",
    title: "December Festival",
    artist: "Pro Sensory",
    category: "jazz",
    tags: ["jazz", "ambient"],
    sourceUrl: "https://nullrights.com/track/1u9y93r3ek",
  },
  {
    file: "Technodono - jetstream joyride.mp3",
    title: "jetstream joyride",
    artist: "Technodono",
    category: "upbeat",
    tags: ["upbeat", "funky", "happy"],
    sourceUrl: "https://nullrights.com/track/0pw696e813",
  },
];

async function main() {
  const catalog = JSON.parse(
    fs.readFileSync(catalogPath, "utf8").replace(/^\uFEFF/, ""),
  );

  for (const track of tracks) {
    if (catalog.items.some((item) => item.fileName === track.file)) {
      console.log("Already imported:", track.title);
      continue;
    }

    const filePath = path.join(downloads, track.file);
    if (!fs.existsSync(filePath)) {
      throw new Error(`Missing file: ${filePath}`);
    }

    const buffer = fs.readFileSync(filePath);
    const uploaded = await uploadAudioFileToS3({
      buffer,
      originalname: track.file,
      mimetype: "audio/mpeg",
      size: buffer.length,
    });

    catalog.items.push({
      id: require("node:crypto").randomUUID(),
      title: track.title,
      artist: track.artist,
      category: track.category,
      tags: track.tags,
      fileName: track.file,
      audioUrl: uploaded.url,
      storageKey: uploaded.key,
      size: uploaded.size,
      license: "CC0-1.0",
      licenseUrl: "https://creativecommons.org/publicdomain/zero/1.0/",
      sourceUrl: track.sourceUrl,
      type: "background",
    });

    fs.writeFileSync(catalogPath, JSON.stringify(catalog, null, 2) + "\n");
    console.log("Uploaded:", track.title);
  }

  console.log("Import complete. Total catalog tracks:", catalog.items.length);
}

main().catch((error) => {
  console.error("Music import failed:", error.message);
  process.exitCode = 1;
});

