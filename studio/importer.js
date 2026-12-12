import { retainArtwork } from './skin.js';
import { blank, clip, person, validate } from './engine.js';

export const exampleScript = [
  '@title 雾灯村',
  '@night 1',
  '@channel wolf',
  '朔：今夜先看看谁会开口。',
  '@channel shared',
  '澪：明天由我先公开。',
  '@day 2',
  '澪：共有者CO。',
  '椿：占い師CO、朔●。',
  '　昨夜、朔さんを占いました。',
  '@quote 澪 | 共有者CO。',
  '@note 椿は朔に黒。澪の相方は潜伏中。',
  '朔：我听到了。请先听完大家的发言。',
  '@vote 第 2 日 · 投票结果',
  '澪 → 朔',
  '椿 → 朔',
  '朔 → 椿',
  '@death 朔 | 朔は処刑されました。',
  '@role 澪 | 共有者',
  '@role 椿 | 占い師',
  '@role 朔 | 人狼',
  '@reveal 役職公開',
].join('\n');

const narratorNames = /^(?:系统|系統|旁白|游戏管理员|主持(?:人)?|システム|GM|ナレーター)$/iu;
const hiddenSpeaker = /(?:の(?:独り言|配信)|[（(](?:独り言|観戦者|霊界|旁观|独白|私语)[）)])$/u;
const wolfAction = /^(?:以.+为首的人狼们决定今晚袭击|(?:.+?を先頭に)?人狼たちは.+(?:襲撃することに|襲撃先に決定))/u;
const timestamp =
  /(?:^|\s)\d{4}[-/]\d{1,2}[-/]\d{1,2}[ T]\s*\d{1,2}:\d{2}:\d{2}$|(?:^|\s)[（(]\d{1,2}:\d{2}:\d{2}[）)]$|^\d{1,2}:\d{2}:\d{2}$/u;
const phaseHeader =
  /^(?:(?:第\s*)?(\d+)\s*(?:天的?|日目の?|日(?:的)?|夜)?\s*([昼晝夜]|白天|夜晚|早晨|朝)?\s*(?:になりました|到来了|開始|开始)?|(?:Day|Night)\s*(\d+))[。！!]?(?:\s*[·・｜|]\s*(.+))?$/iu;
const deathLog =
  /^(?:死体[：:]\s*(.+)|(.+?)\s*(?:被(?:村民)?处刑(?:了)?|被(?:咬杀|袭击致死)(?:了)?|不成样子的尸体被发现了|(?:的尸体|的屍體)被发现了)|(.+?)\s*は\s*(?:処刑されました|無[残惨]な姿で発見されました|死体で発見されました|呪殺されました|村を去りました|誰かの後を追って自ら死を選びました|.+?突然死しました|.+?死亡しました))[。.!！]?$/u;
const ballotLine = /^(.+?)\s*(?:(?:\d+|[０-９]+)\s*票\s*)?(?:→|⇒|->)\s*(.*?)$/u;
const japaneseVote = /^(.+?)(?:さん)?\s*は\s*(.+?)(?:さん)?\s*に投票しました[。.!！]?$/u;
const roleAliases = new Map(
  Object.entries({
    占: '占卜师',
    占卜: '占卜师',
    占卜師: '占卜师',
    占い: '占卜师',
    占い師: '占卜师',
    霊: '灵能者',
    灵能: '灵能者',
    霊能: '灵能者',
    靈能者: '灵能者',
    霊能者: '灵能者',
    猎: '猎人',
    獵人: '猎人',
    狩: '猎人',
    狩人: '猎人',
    共有: '共有者',
    猫: '猫又',
    狼: '人狼',
    狐: '妖狐',
    背德: '背德者',
    背徳: '背德者',
    背徳者: '背德者',
    狂: '狂人',
    村: '村人',
    素村: '村人',
  })
);
const roleNames = [
  ...new Set([
    ...roleAliases.keys(),
    ...roleAliases.values(),
    '狂信者',
    '听狂人',
    '埋毒者',
    '恋人',
    '骑士',
    '騎士',
  ]),
]
  .sort((a, b) => b.length - a.length)
  .join('|');
const claimLead = new RegExp(
  '^(?:[【［\\[]\\s*)?(?:(?:我(?:是|来)?|私は|僕は|わたしは)\\s*)?' +
    '(?:(' +
    roleNames +
    ')\\s*(?:[cC]{1,2}[oO]|カミングアウト)' +
    '|(?:[cC]{1,2}[oO]|カミングアウト)\\s*[:：]?\\s*(' +
    roleNames +
    '))' +
    '(?=$|[\\s。！!：:、，,；;】\\]＝=])',
  'u'
);
const resultRole = /^(?:占卜师|灵能者)$/u;
const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

function channelName(label = '') {
  const key = label.trim().normalize('NFKC').toLowerCase().replaceAll(/\s+/gu, '');
  if (
    /^(?:public|normal|公开|普通讨论|白天讨论|白天发言与公开信息|晨间公开公告|全員|全体|昼の会話|序幕)$/u.test(key)
  )
    return 'public';
  if (/^(?:shared|共有(?:者)?(?:频道|頻道|の会話|会話|发言)?)$/u.test(key)) return 'shared';
  if (/^(?:wolf|wolves|狼人?|人狼(?:频道|頻道|の会話|会話|发言)?)$/u.test(key)) return 'wolf';
  return '';
}

function findName(cast, value, aliases = false) {
  if (!value) return undefined;
  const name = value.trim().normalize('NFKC');
  const exact = cast.filter(item => item.name.trim().normalize('NFKC') === name);
  if (exact.length === 1) return exact[0];
  if (exact.length || !aliases) return undefined;
  const alias = name.replace(/(?:先生|小姐|阁下|さん|様|くん|ちゃん)$/u, '');
  const matches = cast.filter(item => alias && item.name.includes(alias));
  return matches.length === 1 ? matches[0] : undefined;
}

function inferSpeech(item, cast, claims) {
  if (item.type !== 'say' || !item.speaker) return;
  const key = item.channel + '/' + item.speaker;
  const previous = claims.get(key) || claims.get('public/' + item.speaker);
  const body = item.text.trim().normalize('NFKC');
  const co = claimLead.exec(body);
  const role = co && (co[1] || co[2]);
  if (role) item.claim ||= roleAliases.get(role) || role;
  if (item.claim) claims.set(key, item.claim);
  const report = body
    .slice(co?.[0].length || 0)
    .replace(/^[\s】\]：:、，,；;＝=]+/u, '')
    .replace(/^(?:占い|占卜|霊能|灵能)?結果[\s：:]*|^(?:占[卜い]|灵能)结果[\s：:]*/u, '');
  if (!resultRole.test(item.claim || previous)) return;
  const first =
    /^[「『]?([^○◯●。！？!?：:\n、，,；;]{1,40}?)\s*(?:さん)?[」』]?\s*[:=は]?\s*([○◯●]|白|黒|黑|人狼|村人)(?=$|[\s。！!：:、，,；;]|(?:判定|でした)(?=$|[\s。！!]))/u.exec(
      report
    );
  if (!first) return;
  const target = findName(cast, first[1], true);
  if (target || co)
    item.result ||= (target?.name || first[1].trim()) + (/[●黒黑]|人狼/u.test(first[2]) ? '●' : '○');
}

export function parseScript(text, project) {
  if (typeof text !== 'string') throw new Error('请粘贴或选择文字记录。');
  const cast = project.cast.map(item => ({ ...item, faces: item.faces.map(face => ({ ...face })) }));
  const clips = [],
    warnings = [];
  const lastPhase = project.clips.findLast(item => item.type === 'day' || item.type === 'night');
  const claims = new Map();
  for (const item of project.clips) {
    if (item.claim && item.speaker) claims.set(item.channel + '/' + item.speaker, item.claim);
  }
  let day = lastPhase?.day || 1,
    night = lastPhase?.type === 'night';
  let channel = project.clips.at(-1)?.channel || 'public';
  let current,
    section = '',
    vote,
    suppressed = false,
    numberedPhase = Boolean(lastPhase);
  let warnedNativeNight = false;
  const lines = text.replace(/^\uFEFF/u, '').split(/\r\n?|\n/u);
  const warn = (line, message) => warnings.push('第 ' + line + ' 行：' + message);
  const fail = (line, message) => {
    throw new Error('第 ' + line + ' 行：' + message);
  };
  const add = (type, props = {}) => {
    current = clip(type, { channel, ...props });
    clips.push(current);
    return current;
  };
  const ensure = (raw, line, allowNarrator = false) => {
    const name = raw.trim();
    if (allowNarrator && narratorNames.test(name)) return '';
    if (!name || name.length > 100 || narratorNames.test(name)) fail(line, '请填写有效人物名。');
    const same = cast.filter(item => item.name.trim().normalize('NFKC') === name.normalize('NFKC'));
    if (same.length > 1) fail(line, '有多位人物叫「' + name + '」，请先区分重名。');
    if (same.length) return same[0].id;
    const created = person(name);
    cast.push(created);
    return created.id;
  };
  const setChannel = (name, line) => {
    if (!name) fail(line, '频道应为 public（公开）、shared（共有）或 wolf（人狼）。');
    channel = name;
    section = '';
    current = vote = undefined;
    suppressed = false;
  };
  const phase = (type, number, title, body, line) => {
    const nextDay = number ?? (type === 'day' && night && numberedPhase ? day + 1 : day);
    if (!Number.isSafeInteger(nextDay) || nextDay < 1) fail(line, '日期须为正整数。');
    setChannel('public', line);
    day = nextDay;
    numberedPhase = true;
    night = type === 'night';
    add(type, { day, text: body, ...(title && { title }) });
  };
  const startVote = (title, body = '') => {
    section = 'vote';
    vote = add('vote', { title: title || '投票结果', text: body, ballots: [] });
  };
  const addBallot = (who, target, line) => {
    if (!target.trim()) {
      warn(line, '弃权或缺少投票目标，已以文字保留这条记录。');
      vote.text += (vote.text && '\n') + who.trim() + ' →';
      return;
    }
    const voter = ensure(who, line),
      id = ensure(target, line);
    if (vote.ballots.some(ballot => ballot.voter === voter)) {
      warn(line, '检测到重复投票人，已另起一轮。可用 @vote 指明复投。');
      startVote('复投结果');
    }
    vote.ballots.push({ voter, target: id });
  };

  for (const [index, raw] of lines.entries()) {
    const number = index + 1;
    const copy = raw.trim();
    if (!copy) continue;
    const stamp = timestamp.exec(copy);
    const body = stamp ? copy.slice(0, stamp.index).trimEnd() : copy;
    const ended = Boolean(stamp);
    if (!body) {
      if (night && channel === 'public' && current?.speaker && !warnedNativeNight) {
        warn(number, '纯文字夜间日志可能失去频道颜色，请补上 @channel shared 或 @channel wolf 后重新导入。');
        warnedNativeNight = true;
      }
      current = undefined;
      continue;
    }
    const heading = body.replace(/^#{1,6}\s+/u, '').replace(/^\*\*(.+)\*\*$/u, '$1');
    const command = /^[@＠]([\p{L}]+)(?:[\s：:]+(.*))?$/u.exec(heading);
    if (command) {
      const [, name, value = ''] = command;
      const argument = value.trim();
      const [first, ...tail] = argument.split(/\s*[|｜]\s*/u);
      const rest = tail.join(' | ');
      if (/^(?:day|night|白天|夜晚)$/iu.test(name)) {
        if (/^[+-]\d|^\d+[.．]/u.test(first.normalize('NFKC'))) fail(number, '日期须为正整数。');
        const spec = /^(?:(\d+)(?:\s+|$))?(.*)$/u.exec(first.normalize('NFKC'));
        phase(
          /^(?:night|夜晚)$/iu.test(name) ? 'night' : 'day',
          spec[1] ? Number(spec[1]) : undefined,
          spec[2],
          rest,
          number
        );
      } else if (/^(?:channel|频道|頻道)$/iu.test(name)) {
        setChannel(channelName(argument), number);
      } else if (/^(?:title|标题|標題|reveal|揭晓|揭曉)$/iu.test(name)) {
        section = '';
        add(/^(?:reveal|揭晓|揭曉)$/iu.test(name) ? 'reveal' : 'title', { title: first, text: rest });
      } else if (/^(?:vote|投票)$/iu.test(name)) {
        startVote(first, rest);
      } else if (/^(?:death|死亡|处刑|処刑)$/iu.test(name)) {
        section = '';
        add('death', { target: ensure(first, number), text: rest || first + ' 退场了。' });
      } else if (/^(?:role|身份|役職)$/iu.test(name)) {
        if (!rest) fail(number, '请用「@role 人物名 | 身份」。');
        const id = ensure(first, number);
        cast.find(item => item.id === id).role = rest;
      } else if (/^(?:co|claim|result|结果|結果|note|笔记|備考|quote|引用|duration|时长|時間)$/iu.test(name)) {
        const line = current || clips.at(-1);
        if (!line || !argument) fail(number, '该标记需要紧跟一段已有内容，且须填写参数。');
        if (/^(?:co|claim|result|结果|結果)$/iu.test(name) && (line.type !== 'say' || !line.speaker))
          fail(number, 'CO 和结果须附在带人物名的发言后。');
        if (/^(?:co|claim)$/iu.test(name)) line.claim = roleAliases.get(argument) || argument;
        else if (/^(?:result|结果|結果)$/iu.test(name)) line.result = argument;
        else if (/^(?:note|笔记|備考)$/iu.test(name)) line.note = argument;
        else if (/^(?:quote|引用)$/iu.test(name)) {
          if (!tail.length) fail(number, '请用「@quote 人物名 | 引文」。');
          line.quote = { name: first, text: rest };
        } else {
          const decimal = argument.normalize('NFKC');
          const seconds = /^(?:\d+(?:\.\d*)?|\.\d+)$/u.test(decimal) ? Number(decimal) : NaN;
          if (!Number.isFinite(seconds) || seconds < 0) fail(number, '时长须为非负秒数。');
          line.duration = seconds;
        }
      } else {
        fail(number, '不认识标记 @' + name + '。可用 @title 添加自定义标题。');
      }
      continue;
    }

    if (/^[@＠]\p{L}/u.test(heading)) fail(number, '标记名和内容之间须留空格。');
    if (/^\/\/(?:\s|$)/u.test(heading)) continue;
    const system = /^(?:系统|系統|システム|旁白)[：:]\s*(.*)$/u.exec(heading);
    if (system && !system[1]) {
      current = undefined;
      continue;
    }
    const label = (system?.[1] || heading).replace(/^[【\[](.+)[】\]]$/u, '$1');
    const phaseText =
      /^(?:第|Day\s|Night\s|\d+\s*(?:日|天|夜))/iu.test(label) && phaseHeader.exec(label.normalize('NFKC'));
    if (phaseText) {
      const [, dayNo, phaseWord, englishNo, subtitle] = phaseText;
      const isNight = /夜/u.test(phaseWord || '') || /^Night/iu.test(label) || /^(?:第\s*)?\d+\s*夜/u.test(label);
      phase(isNight ? 'night' : 'day', Number(dayNo || englishNo), subtitle, label, number);
      const privateChannel = channelName(subtitle);
      if (privateChannel && privateChannel !== 'public') setChannel(privateChannel, number);
      continue;
    }
    const nightSection = /^(?:夜晚|夜|夜間)(?:\s*[·・｜|]\s*(.+))?$/u.exec(label);
    if (nightSection) {
      if (!night) phase('night', day, '', '', number);
      if (nightSection[1]) setChannel(channelName(nightSection[1]), number);
      continue;
    }
    const sectionLabel = label.replace(/^[【\[]|[】\]]$/gu, '').trim();
    const nextChannel = channelName(sectionLabel);
    if (nextChannel) {
      if (
        /^(?:白天讨论|白天发言与公开信息|晨间公开公告|昼の会話)$/u.test(sectionLabel) &&
        (night || !numberedPhase)
      ) {
        phase('day', day, '', '', number);
      }
      setChannel(nextChannel, number);
      continue;
    }
    if (
      /^(?:投票与处刑|(?:再)?投票結果|(?:复)?投票结果|第\s*\d+\s*轮投票|投票結果（再投票）)[：:]?$/u.test(label)
    ) {
      if (!vote || vote.ballots.length || section !== 'vote') startVote(label.replace(/[：:]$/u, ''));
      continue;
    }
    if (/^昼の議論時間が終了しました。投票してください。?$/u.test(label)) {
      startVote('', label);
      continue;
    }
    if (/^(?:对局结果|游戏结果)$/u.test(label)) {
      section = 'result';
      current = undefined;
      continue;
    }
    if (/^当日公开占灵猎列表$/u.test(label)) {
      section = 'notes';
      current = undefined;
      continue;
    }
    if (/^(?:観戦者の会話|霊界(?:の会話)?|独り言|助言)$/u.test(label)) {
      warn(number, '此频道没有对应视角。下列发言将跳过，直到下一段频道或昼夜标记。');
      suppressed = true;
      current = undefined;
      continue;
    }
    if (suppressed) continue;

    const death = deathLog.exec(label);
    if (death) {
      const rawName = (death[1] || death[2] || death[3]).trim();
      const name = findName(cast, rawName)?.name || rawName.replace(/さん$/u, '');
      section = '';
      add('death', { target: ensure(name, number), text: label, channel: 'public' });
    } else if (wolfAction.test(label)) {
      section = '';
      add('say', { channel: 'wolf', text: label });
    } else {
      const ballot = japaneseVote.exec(label) || ballotLine.exec(label);
      if (ballot && (section === 'vote' || japaneseVote.test(label) || /\d\s*票\s*→/u.test(label))) {
        if (section !== 'vote' || !vote) startVote('');
        addBallot(ballot[1], ballot[2], number);
      } else if (section === 'notes' && !command) {
        const last = clips.at(-1) || add('title', { title: '公开记录' });
        last.note = [last.note, label].filter(Boolean).join('\n');
      } else {
        const reply = /^回复\s+(.+?)$/u.exec(label);
        const quotes = [];
        while (reply && /^\s*「.*」\s*$/u.test(lines[index + quotes.length + 1] || '')) {
          quotes.push(lines[index + quotes.length + 1].trim().slice(1, -1));
        }
        if (reply && quotes.length && current?.type === 'say') {
          current.quote = { name: reply[1], text: quotes.join('\n') };
          for (let offset = 1; offset <= quotes.length; offset++) lines[index + offset] = '';
          continue;
        }
        const explicit = /^(?:[◆◇]\s*)?([^:：\n]{1,100})[：:]\s*(.*)$/u.exec(body);
        const known = explicit && findName(cast, explicit[1]);
        const prosePrefix =
          explicit &&
          /[。！？!?，,、；;]|^(?:https?|占卜(?:结果)?|占い結果|霊能結果|灵能结果|注|备注|配置|结果)$/iu.test(
            explicit[1]
          );
        if (explicit && (known || (!prosePrefix && !/^\s/u.test(raw)))) {
          if (hiddenSpeaker.test(explicit[1])) {
            warn(number, '已跳过未映射到公开、共有或人狼的发言。');
            current = undefined;
            // Plain text from the log often splits the name, comment, and timestamp onto separate lines.
            for (let cursor = index + 1; !ended && !explicit[2] && cursor < lines.length; cursor++) {
              const following = lines[cursor].trim();
              if (
                /^[@＠#]|^[^:：]{1,100}[：:]|^(?:第\s*\d+|\d+\s*日)/u.test(following) &&
                !timestamp.test(following)
              )
                break;
              lines[cursor] = '';
              if (timestamp.test(following)) break;
            }
            continue;
          }
          if (night && channel === 'public' && !narratorNames.test(explicit[1]) && !warnedNativeNight) {
            warn(number, '纯文字夜间日志可能失去频道颜色，请补上 @channel shared 或 @channel wolf 后重新导入。');
            warnedNativeNight = true;
          }
          section = '';
          add('say', { speaker: ensure(explicit[1], number, true), text: explicit[2] });
        } else if (section === 'result') {
          section = '';
          add('title', { title: '对局结果', text: label });
        } else if (current?.type === 'say') {
          current.text += (current.text ? '\n' : '') + body;
        } else {
          section = '';
          add('say', { text: body });
        }
      }
    }
    if (ended && section !== 'vote') current = undefined;
  }

  for (const item of clips) inferSpeech(item, cast, claims);
  return { cast, clips, warnings };
}

const sceneTypes = new Map([
  ['day', 'day'],
  ['night', 'night'],
  ['vote', 'vote'],
  ['execution', 'death'],
  ['death', 'death'],
  ['reveal', 'reveal'],
]);

function localAsset(value) {
  if (typeof value !== 'string' || !value.startsWith('assets/')) return '';
  let decoded;
  try {
    decoded = decodeURIComponent(value);
  } catch {
    return '';
  }
  if (/[\\<>:"|#?*\u0000-\u001f\u007f]/u.test(decoded) || /%(?:2e|2f|5c|00)/iu.test(value)) return '';
  return decoded.split('/').some(part => !part || /[. ]$/u.test(part)) ? '' : value;
}

function legacyDay(text) {
  const date = (text || '').normalize('NFKC').match(/(?:第\s*)?(\d+)\s*(?:日|夜|天)/u);
  const day = Number(date?.[1]);
  return Number.isSafeInteger(day) && day > 0 ? day : undefined;
}

function legacyNotes(layers) {
  const changes = new Map();
  for (const layer of layers) {
    if (layer.note?.part !== 'body' || layer.type !== 'text') continue;
    if (/^(?:日期|处刑记录|死体记录|公开记录)$/u.test(layer.name || '')) continue;
    for (const row of layer.note.changes || []) {
      const next = row.hidden ? '' : row.text;
      if (next !== undefined) changes.set(row.clipId, next || '-');
    }
  }
  return changes;
}

export function fromLegacy(source) {
  if (source?.version !== 1 || !Array.isArray(source.characters) || !Array.isArray(source.clips)) {
    throw new Error('旧工程格式无效，需要 v1 人物名单与时间线。');
  }
  const project = blank(source.title || '未命名村');
  const layers = source.layers || [];
  const assets = new Map((source.assets || []).map(asset => [asset.id, asset]));
  const src = id => localAsset(assets.get(id)?.src);
  const reveals = new Map(
    source.clips.flatMap(item => item.revealEntries || []).map(row => [row.characterId, row])
  );
  const legacyCast = new Map(source.characters.map(row => [row.id, row]));
  const roster = new Map(),
    exits = new Map();
  for (const layer of layers) {
    const data = layer.roster;
    if (!data || typeof data !== 'object') continue;
    const id = legacyCast.has(data.characterId)
      ? data.characterId
      : source.characters.find(item => item.name === layer.name)?.id;
    if (!id) continue;
    roster.set(id, data);
    for (const row of data.changes || []) {
      if (row.state !== 'executed' && row.state !== 'killed') continue;
      const existing = exits.get(row.clipId) || [];
      existing.push({ id, state: row.state });
      exits.set(row.clipId, existing);
    }
  }
  const portraitLayer = layers.find(layer => layer.type === 'portrait' && !layer.clipId);
  const toStageX = 1920 / (source.width || 1920);
  const toStageY = 1080 / (source.height || 1080);
  for (const row of source.characters) {
    const base = person(row.name);
    const expressions = row.expressions || [];
    const defaultFace = expressions.find(item => item.id === row.defaultExpressionId);
    const portrait = src(defaultFace?.assetId) || src(row.portraitId);
    const avatar = src(roster.get(row.id)?.alive) || portrait;
    const faces = expressions.map(item => ({ id: item.id, name: item.name, src: src(item.assetId) }));
    const transform = row.portraitTransform || {};
    const zoom = (transform.scale ?? 1) * (defaultFace?.scale ?? 1);
    const offsetX = ((transform.dx ?? 0) + (defaultFace?.dx ?? 0)) * toStageX;
    // v1 enlarged from the bottom of its portrait box; v2 positions from the top.
    const height = (portraitLayer?.h ?? 0) * (1 - (defaultFace?.framing?.top ?? 0));
    const offsetY = ((transform.dy ?? 0) + (defaultFace?.dy ?? 0) + height * (1 - zoom)) * toStageY;
    const reveal = reveals.get(row.id);
    project.cast.push({
      ...base,
      zoom: Math.max(0.84, Math.min(1.32, zoom)),
      offsetX,
      offsetY: Math.max(-14, Math.min(45, offsetY)),
      id: row.id,
      role: reveal?.job || row.role || '',
      avatar,
      portrait,
      faces,
      ending: reveal?.result || '',
      credit: reveal?.credit === '待填写' ? '' : reveal?.credit || '',
    });
  }

  const background =
    layers.find(layer => layer.sceneryBase) ||
    layers.find(layer => layer.type === 'image' && !layer.hidden && /^(?:背景|backdrop)$/iu.test(layer.name || ''));
  project.style.day = src(background?.assetId) || project.style.day;
  let findingNight = false;
  for (const row of source.clips) {
    if (row.sceneType === 'night') findingNight = true;
    if (row.sceneType === 'day') findingNight = false;
    const marker = row.scenery;
    if (findingNight && src(marker?.assetId) && !/白天|白昼|白晝/u.test(marker?.name || '')) {
      project.style.night = src(marker.assetId);
      break;
    }
  }

  const notes = legacyNotes(layers);
  const claims = new Map();
  const converted = new Map();
  let day = 1,
    night = false,
    seenPhase = false,
    channel = 'public',
    scenery = '';
  for (const [index, row] of source.clips.entries()) {
    const scene = row.kind === 'scene' || Boolean(row.sceneType);
    const authoredText = row.text || '';
    let type = scene ? sceneTypes.get(row.sceneType) || 'title' : 'say';
    // The v1 editor also used a day-style card for the match's final verdict.
    if (type === 'day' && !legacyDay(authoredText) && /胜利|勝利|敗北|引き分け/u.test(row.title || ''))
      type = 'title';
    if (type === 'night' || type === 'day') {
      const nextNight = type === 'night';
      day = legacyDay(authoredText) || legacyDay(row.title) || (seenPhase && night && !nextNight ? day + 1 : day);
      night = nextNight;
      seenPhase = true;
      channel = 'public';
      scenery = '';
    }
    if (row.scenery) {
      channel = channelName(row.scenery.channel || row.scenery.name?.split(/[·・]/u).at(-1)) || 'public';
      scenery = src(row.scenery.assetId);
    }

    const speaker = legacyCast.has(row.characterId) ? row.characterId : '';
    const prop = {
      id: row.id,
      speaker,
      text: authoredText,
      channel: channelName(row.channel) || (scene ? 'public' : channel),
    };
    if (!speaker && !scene && wolfAction.test(authoredText)) prop.channel = 'wolf';
    if (type === 'day' || type === 'night') prop.day = day;
    if (row.title) prop.title = row.title;
    if (!scene && scenery && scenery !== project.style[night ? 'night' : 'day']) prop.bg = scenery;
    if (scene && Number.isFinite(row.duration)) prop.duration = row.duration;
    // v1 playback adds its three-second intro to the persisted reveal rows.
    if (type === 'reveal' && Array.isArray(row.revealEntries)) {
      prop.cards = row.revealEntries.length > 0;
      prop.duration = row.revealEntries.length ? 3 + row.revealEntries.length * (339 / 30) : 5;
    }

    if (!scene) {
      const character = legacyCast.get(speaker);
      const known = new Set((character?.expressions || []).map(item => item.id));
      const cues = row.cues || [];
      const codepoints = Array.from(authoredText);
      const boundaries = new Map([[0, 0]]);
      let offset = 0,
        position = 0;
      for (const { segment } of segmenter.segment(authoredText)) {
        offset += Array.from(segment).length;
        boundaries.set(offset, ++position);
      }
      prop.face = known.has(row.expressionId) ? row.expressionId : '';
      prop.speed = row.rate ?? project.style.speed;
      prop.hold = (row.hold ?? project.style.hold) + (codepoints.length - position) / prop.speed;
      prop.cues = cues.map(cue => {
        const at = Math.max(0, Math.min(codepoints.length, Math.trunc(cue.at) || 0));
        let boundary = at;
        while (!boundaries.has(boundary)) boundary--;
        return {
          at: boundaries.get(boundary),
          pause: cue.pause,
          ...(known.has(cue.expressionId) && { face: cue.expressionId }),
        };
      });
      if (authoredText && !prop.cues.some(cue => cue.at === 0 && cue.pause > 0)) {
        prop.cues.unshift({ at: 0, pause: 0.2 });
      }
    }
    if (type === 'vote') {
      prop.ballots = (row.ballots || []).flatMap(ballot => {
        const voter =
          project.cast.find(item => item.id === ballot.voter) || findName(project.cast, ballot.voter, true);
        const target =
          project.cast.find(item => item.id === ballot.target) || findName(project.cast, ballot.target, true);
        return voter && target ? [{ voter: voter.id, target: target.id }] : [];
      });
      if (row.tieText) prop.text += (prop.text ? '\n' : '') + row.tieText;
    }
    const state = exits.get(row.id);
    if (type === 'death' || state?.length === 1) {
      type = 'death';
      const name = row.executionTarget || '';
      const target = project.cast.find(item => item.id === name) || findName(project.cast, name, true);
      prop.target = state?.[0]?.id || target?.id || '';
      prop.text = row.wordingOverride || authoredText.replaceAll('{name}', target?.name || name);
      if (state?.[0]?.state === 'killed') prop.title = '夜间退场';
      else if (row.wordingOverride && !/处刑|処刑/u.test(row.wordingOverride)) prop.title = '退场';
      if (!scene) {
        prop.duration =
          Array.from(authoredText).length / prop.speed +
          (row.hold || 0) +
          (prop.cues || []).reduce((total, cue) => total + cue.pause, 0);
        delete prop.face;
        delete prop.cues;
        delete prop.speed;
        delete prop.hold;
      }
    }
    if (type === 'title' && !prop.text) {
      if (row.opening) {
        prop.text = (row.opening.pages || [])
          .flatMap(page => page.boxes || [])
          .map(box => box.text)
          .filter(Boolean)
          .join('\n');
        prop.bg = src(row.opening.backgroundId) || prop.bg || '';
      } else {
        prop.text = (row.results || [])
          .map(result => result.text)
          .filter(Boolean)
          .join('\n');
      }
    }
    if (row.reply?.speaker || row.reply?.text) {
      prop.quote = { name: row.reply.speaker || '', text: row.reply.text || '' };
    }
    if (notes.has(row.id)) prop.note = notes.get(row.id);
    const item = clip(type, prop);
    inferSpeech(item, project.cast, claims);
    converted.set(row.id, item);
    project.clips.push(item);

    // Each v2 death card records a single player. Preserve simultaneous exits as consecutive cards.
    for (const extra of state?.slice(type === 'death' ? 1 : 0) || []) {
      const target = project.cast.find(member => member.id === extra.id);
      project.clips.push(
        clip('death', {
          channel: prop.channel,
          target: extra.id,
          text: target.name + ' 退场了。',
          duration: 1 / 30,
        })
      );
    }
    if (index === 0) {
      for (const [id, state] of roster) {
        if ((state.initial === 'executed' || state.initial === 'killed') && item.target !== id) {
          project.clips.splice(
            project.clips.indexOf(item),
            0,
            clip('death', {
              target: id,
              text: project.cast.find(member => member.id === id).name + ' 已退场。',
              duration: 1 / 30,
            })
          );
        }
      }
    }
  }

  for (const track of layers) {
    if (track.type !== 'audio') continue;
    const path = src(track.assetId);
    if (!path) continue;
    const sound = {
      src: path,
      name: assets.get(track.assetId)?.name || track.name || '音频',
      volume: track.volume ?? 1,
    };
    const clipId = track.clipId || track.audioTrack?.startClipId;
    if (clipId && converted.has(clipId)) converted.get(clipId).sound ||= sound;
    else if (!clipId) project.music ||= sound;
  }
  retainArtwork(project, source);
  return validate(project);
}
