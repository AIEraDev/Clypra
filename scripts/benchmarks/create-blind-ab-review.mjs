import fs from "node:fs";
import path from "node:path";
import { loadSubjectMatteManifest } from "./validate-subject-matte-manifest.mjs";

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function seedFromManifest(manifest) {
  let hash = 2166136261;
  for (const character of `${manifest.manifestId}:${manifest.appCommit}:blind-ab`) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function renderPathIndex(paths) {
  const index = new Map();
  for (const renderPath of paths ?? []) {
    const name = path.basename(renderPath);
    const match = /^(.*)-([^-/]+)-(\d+)-text-behind\.svg$/.exec(name);
    if (!match) continue;
    index.set(`${match[1]}::${match[3]}::${match[2]}`, renderPath);
  }
  return index;
}

export function createBlindAbReview(manifest, report, options = {}) {
  const renderIndex = renderPathIndex(report.textBehindRenderPaths);
  const models = manifest.models.map((model) => model.id);
  if (models.length < 2) throw new Error("Blind A/B review requires at least two benchmark models");
  const seed = options.seed ?? seedFromManifest(manifest);
  const random = seededRandom(seed);
  const frames = new Map();
  for (const row of report.frameResults ?? []) {
    const key = `${row.clipId}::${row.timestampUs}`;
    if (!frames.has(key)) frames.set(key, { clipId: row.clipId, timestampUs: row.timestampUs, referenceTier: "human-preference", models: new Set() });
    frames.get(key).models.add(row.model);
  }
  const pairCandidates = [];
  for (const frame of frames.values()) {
    const available = models.filter((model) => frame.models.has(model));
    if (available.length < 2) continue;
    for (let left = 0; left < available.length; left += 1) {
      for (let right = left + 1; right < available.length; right += 1) {
        pairCandidates.push({ frame, firstModel: available[left], secondModel: available[right] });
      }
    }
  }
  for (let index = pairCandidates.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [pairCandidates[index], pairCandidates[swap]] = [pairCandidates[swap], pairCandidates[index]];
  }
  const items = pairCandidates.flatMap(({ frame, firstModel, secondModel }, index) => {
    const leftModel = index % 2 === 0 ? firstModel : secondModel;
    const rightModel = index % 2 === 0 ? secondModel : firstModel;
    const leftPath = renderIndex.get(`${frame.clipId}::${frame.timestampUs}::${leftModel}`);
    const rightPath = renderIndex.get(`${frame.clipId}::${frame.timestampUs}::${rightModel}`);
    if (!leftPath || !rightPath) return [];
    return [{
      id: `ab-${index + 1}`,
      clipId: frame.clipId,
      timestampUs: frame.timestampUs,
      referenceTier: "human-preference",
      left: { renderPath: leftPath },
      right: { renderPath: rightPath },
      answer: { leftModel, rightModel },
    }];
  });
  return {
    schemaVersion: 1,
    reviewId: `${manifest.manifestId}-blind-ab`,
    manifestId: manifest.manifestId,
    appCommit: manifest.appCommit,
    seed,
    referenceTier: "human-preference",
    modelsCompared: models,
    items,
    answerKey: Object.fromEntries(items.map((item) => [item.id, item.answer])),
  };
}

export function renderBlindAbHtml(review) {
  const { modelsCompared: _hiddenModels, answerKey: _hiddenAnswerKey, ...presentationReview } = review;
  presentationReview.items = presentationReview.items.map(({ answer: _hiddenAnswer, ...item }) => item);
  const payload = JSON.stringify(presentationReview).replace(/</g, "\\u003c");
  return `<!doctype html>
<html><head><meta charset="utf-8"><title>Blind subject cutout review</title>
<style>body{font:16px system-ui;background:#101318;color:#e9eef2;margin:24px}main{max-width:1100px;margin:auto}.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}.card{background:#171c24;border:1px solid #334052;border-radius:12px;padding:12px}.card img{width:100%;background:#fff;border-radius:8px}.actions{display:flex;gap:8px;margin-top:10px}button{padding:10px 14px;border:1px solid #4aaed0;border-radius:8px;background:#18232b;color:#e9eef2;cursor:pointer}button:disabled{opacity:.45}.done{color:#63d6a5}</style></head>
<body><main><h1>Blind subject cutout review</h1><p>Choose the render that keeps the subject in front of the sample text. Model identities are hidden. Results are tagged human-preference and cannot select Auto.</p><div id="app"></div><button id="export">Export choices</button></main>
<script>const review=${payload};const choices=[];const app=document.getElementById('app');
function show(i){if(i>=review.items.length){app.innerHTML='<p class="done">Review complete. Export your choices.</p>';return}const item=review.items[i];app.innerHTML='<p>Frame '+(i+1)+' of '+review.items.length+' · '+item.clipId+' · '+item.timestampUs+'µs</p><div class="grid"><div class="card"><img src="'+item.left.renderPath+'"><div class="actions"><button data-choice="left">Left looks better</button></div></div><div class="card"><img src="'+item.right.renderPath+'"><div class="actions"><button data-choice="right">Right looks better</button></div></div></div><div class="actions"><button data-choice="tie">Tie / unclear</button><button data-choice="neither">Neither is good</button></div>';document.querySelectorAll('[data-choice]').forEach(b=>b.onclick=()=>{choices.push({itemId:item.id,choice:b.dataset.choice,referenceTier:'human-preference'});show(i+1)})}document.getElementById('export').onclick=()=>{const blob=new Blob([JSON.stringify({...review,choices},null,2)+'\\n'],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=review.reviewId+'-choices.json';a.click();URL.revokeObjectURL(a.href)};show(0);</script></body></html>`;
}

function materializeBlindReviewAssets(review, outputPath) {
  const outputDirectory = path.dirname(path.resolve(outputPath));
  const assetDirectory = path.join(outputDirectory, `${path.basename(outputPath, path.extname(outputPath))}.assets`);
  fs.mkdirSync(assetDirectory, { recursive: true });
  const materialized = structuredClone(review);
  for (const item of materialized.items) {
    for (const side of ["left", "right"]) {
      const sourcePath = review.items.find((candidate) => candidate.id === item.id)[side].renderPath;
      const destinationName = `${item.id}-${side}.svg`;
      fs.copyFileSync(sourcePath, path.join(assetDirectory, destinationName));
      item[side].renderPath = `${path.basename(assetDirectory)}/${destinationName}`;
    }
    delete item.answer;
  }
  return materialized;
}

export function createBlindAbReviewFromFiles(manifestPath, reportPath, outputPath) {
  const manifest = loadSubjectMatteManifest(manifestPath);
  const report = JSON.parse(fs.readFileSync(path.resolve(reportPath), "utf8"));
  const review = materializeBlindReviewAssets(createBlindAbReview(manifest, report), outputPath);
  fs.writeFileSync(path.resolve(outputPath), renderBlindAbHtml(review));
  fs.writeFileSync(`${path.resolve(outputPath)}.answer-key.json`, JSON.stringify({
    reviewId: review.reviewId,
    seed: review.seed,
    answerKey: review.answerKey,
  }, null, 2) + "\n");
  return review;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const [manifestPath, reportPath, outputPath] = process.argv.slice(2);
  if (!manifestPath || !reportPath || !outputPath) {
    console.error("Usage: node scripts/benchmarks/create-blind-ab-review.mjs <manifest.json> <report.json> <review.html>");
    process.exitCode = 1;
  } else {
    try {
      const review = createBlindAbReviewFromFiles(manifestPath, reportPath, outputPath);
      console.log(`Created blind A/B review with ${review.items.length} frames: ${outputPath}`);
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  }
}
