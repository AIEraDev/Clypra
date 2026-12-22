import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
const root=process.cwd();
const coverage=JSON.parse(await readFile(resolve(root,"scripts/skills/coverage-map.json"),"utf8"));
const cases=JSON.parse(await readFile(resolve(root,"scripts/skills/routing-cases.json"),"utf8"));
const targetDescriptions=JSON.parse(await readFile(resolve(root,"scripts/skills/routing-target-descriptions.json"),"utf8"));
const selectedGroup=process.argv[2]??null;
const groupOf=(skill)=>coverage.sources[skill]?.targetSkill??skill;
const selected=selectedGroup?cases.filter(c=>groupOf(c.before)===selectedGroup):cases;
const stop=new Set("a an and are as at be before by for from how i in into is it of on or should the this to use when you your clypra editor".split(" "));
const tokenize=s=>new Set(s.toLowerCase().match(/[a-z0-9]+/g)?.filter(x=>x.length>1&&!stop.has(x))??[]);
const beforeItems=Object.entries(coverage.sources).map(([name,r])=>({name,desc:r.description}));
const afterItems=Object.entries(targetDescriptions).map(([name,desc])=>({name,desc}));
const idf=(term,items)=>Math.log(1+(items.length+1)/(1+items.filter(x=>tokenize(x.desc).has(term)).length));
function route(prompt,items){const terms=tokenize(prompt);const scored=items.map(item=>{let score=0;const dt=tokenize(item.desc);for(const term of terms)if(dt.has(term))score+=idf(term,items);return{name:item.name,score:Number(score.toFixed(8))}}).sort((a,b)=>b.score-a.score);const max=scored[0]?.score??0;return{winner:max?scored[0].name:null,tied:max?scored.filter(x=>x.score===max).map(x=>x.name):[]}}
let beforeOk=0,afterOk=0,collisions=0;const details=[];
for(const c of selected){const before=route(c.prompt,beforeItems);const after=route(c.prompt,afterItems);if(before.winner===c.before)beforeOk++;if(after.winner===c.after)afterOk++;if(after.tied.length>1)collisions++;details.push({prompt:c.prompt,beforeExpected:c.before,beforeWinner:before.winner,afterExpected:c.after,afterWinner:after.winner,afterTied:after.tied})}
console.log(JSON.stringify({group:selectedGroup??"all",cases:selected.length,beforeAccuracy:`${beforeOk}/${selected.length}`,afterAccuracy:`${afterOk}/${selected.length}`,afterCollisions:collisions,details},null,2));
if(afterOk<beforeOk||collisions)process.exit(1);
