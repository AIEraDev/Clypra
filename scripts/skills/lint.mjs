import fs from 'node:fs';
import path from 'node:path';
const root=process.cwd(), base=path.join(root,'.agents/skills'), errs=[]; const names=new Set();
const skillFiles=[];
function walk(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true})){const p=path.join(dir,e.name);if(e.isDirectory())walk(p);else if(e.isFile()&&e.name==='SKILL.md'){skillFiles.push(p);check(p);}}}
function check(file){const folder=path.basename(path.dirname(file)), s=fs.readFileSync(file,'utf8'); const fm=s.match(/^---\s*\n([\s\S]*?)\n---\s*(?:\n|$)/); if(!fm){errs.push(`${file}: missing frontmatter`);return;} const name=fm[1].match(/^name:\s*(\S+)\s*$/m)?.[1], desc=fm[1].match(/^description:\s*>-?\s*\n((?:[ \t]+.*\n?)+)|^description:\s*(.*)$/m); if(name!==folder)errs.push(`${file}: name must equal folder ${folder}`); if(names.has(name))errs.push(`${file}: duplicate name ${name}`);names.add(name);let d=desc?.[1]?.replace(/^\s+/gm,' ').trim()||desc?.[2]?.trim()||'';if(!d)errs.push(`${file}: description missing`);if(d.length>=1024)errs.push(`${file}: description >=1024 chars`);if(s.split('\n').length>500)errs.push(`${file}: SKILL.md >500 lines`);if(file.includes('/references/')&&s.split('\n').length>1200)errs.push(`${file}: reference >1200 lines`);for(const m of s.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)){const u=m[1].split('#')[0];if(u&&!/^(https?:|mailto:|#)/.test(u)){let target=u.startsWith('file://')?decodeURIComponent(new URL(u).pathname):path.resolve(path.dirname(file),u);if(!fs.existsSync(target))errs.push(`${file}: unresolved ${u}`);}} }
walk(base);
for (const skill of skillFiles) {
  const dir=path.dirname(skill), source=fs.readFileSync(skill,'utf8');
  const linked=new Set([...source.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)].map((m)=>m[1].split('#')[0]).filter((u)=>u&&!/^(https?:|mailto:|#|file:)/.test(u)).map((u)=>path.resolve(dir,u)));
  const refs=path.join(dir,'references');
  if(fs.existsSync(refs)) for(const f of fs.readdirSync(refs,{withFileTypes:true})) if(f.isFile()&&!linked.has(path.join(refs,f.name))) errs.push(`${skill}: orphan reference ${f.name}`);
}
for(const f of fs.readdirSync(base,{recursive:true,withFileTypes:true}).filter((e)=>e.isFile()&&e.parentPath.includes(`${path.sep}references${path.sep}`)&&e.name.endsWith('.md'))){
 const full=path.join(f.parentPath,f.name), source=fs.readFileSync(full,'utf8');
 for(const m of source.matchAll(/\[[^\]]*\]\(([^)]+)\)/g)){const u=m[1].split('#')[0];if(u&&!/^(https?:|mailto:|#|file:)/.test(u)&&path.resolve(path.dirname(full),u).includes(`${path.sep}references${path.sep}`))errs.push(`${full}: reference chain to ${u}`);}
}
if(errs.length){console.error(errs.join('\n'));process.exit(1);} console.log(`Skills lint passed: ${names.size} unique skills; frontmatter, descriptions, links, and size limits valid.`);
