import { clipDuration, frameAt, isSceneClip, sceneTextAt, tallyVotes, timeline, SCRIPT_AUDIO_TRACKS } from '../model.js';
import { assetURL } from '../media/source.js';
import { audioSpans } from '../media/audio-spans.js';
import { audioRangeLabel, scriptAudioTrack } from '../script-audio.js';
import { enableScriptAudioDrag } from '../script-audio-rail.js';
import { noteDefinition } from '../notes.js';
import { rosterDefinition } from '../roster.js';
import { resolvePortrait } from '../portrait-layout.js';
import { node } from './controls.js';

const flowNames = { vote: '投票', execution: '处刑', night: '夜晚结算', day: '白天开始', opening: '开幕说明', reveal: '身份揭晓', custom: '自定义流程' };
const railText = text => (text || '').replace(/\s+/g, ' ').trim().slice(0, 112);
const flowLabel = clip => clip.sceneType === 'vote' && clip.sceneStyle !== 'preset'
  ? clip.sceneStyle === 'replay' ? '投票与处刑（旧版）' : '投票（旧版）'
  : flowNames[clip.sceneType] || '自定义流程';

function flowSummary(clip) {
  const details = [];
  if (clip.title && clip.title !== flowNames[clip.sceneType]) details.push(railText(clip.title));
  if (clip.sceneType === 'vote') {
    const votes = tallyVotes(clip.ballots);
    details.push(votes.ballots.length ? `${votes.ballots.length} 人已记票` : '尚未记票');
    if (clip.tieText?.trim()) details.push(clip.tieText.trim());
    if (votes.counts.length) details.push(votes.counts.map(({ target, votes }) => `${target} ${votes}票`).join(' / '));
  } else if (clip.sceneType === 'execution' && clip.sceneStyle === 'preset') {
    details.push(railText(sceneTextAt(clip, 0)));
  } else if (clip.sceneType === 'reveal') {
    details.push(`${clip.revealEntries.length} 人`);
  } else if (clip.opening) {
    details.push(String(clip.opening.pages.length) + ' 页');
  } else {
    const copy = railText((clip.results || []).filter(row => row.shot !== 'black').map(row => row.text).filter(Boolean).join(' · ') || clip.text);
    if (copy) details.push(copy);
  }
  details.push(`${Number(clipDuration(clip).toFixed(2))} 秒`);
  return details.join(' · ');
}

export const segmentKind = clip => isSceneClip(clip) ? (flowNames[clip.sceneType] || '自定义演出') : '发言';

export function createScriptList(ctx, { button, glyph }, { selectSpeech, selectNote, expressionFor, onPlayingClip }) {
  const list = ctx.scriptList;
  const project = () => ctx.getProject();
  const scriptRows = new Map();
  const scriptSteps = new Map();
  let playingId;
  let listedId = '';
  let scriptOrder = [];
  let wasPlaying = false;
  const playhead = node('span', 'script-playhead');
  playhead.setAttribute('aria-hidden', 'true');
  const cancelAudioDrag = enableScriptAudioDrag(ctx, scriptSteps);
  function render(selected) {
    if (!list) return;
    const p = project();
    const characters = new Map(p.characters.map(character => [character.id, character]));
    const assets = new Map(p.assets.map(asset => [asset.id, asset]));
    const avatars = new Map();
    for (const layer of p.layers) {
      const portrait = rosterDefinition(p, layer)?.alive;
      if (portrait) avatars.set(layer.name, avatars.has(layer.name) ? '' : portrait);
    }
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset.speechId : '';
    const scroll = list.scrollTop;
    const selectedIndex = p.clips.findIndex(clip => clip.id === selected?.id);
    const selectedScenery = p.clips.slice(0, selectedIndex + 1).findLast(clip => clip.scenery)?.id || '';
    let sceneryId = '', sceneryName = '当前布景';
    const updates = new Map();
    for (const layer of p.layers) {
      const note = noteDefinition(layer);
      if (!note || layer.type !== 'text' || layer.id === 'village-final-day') continue;
      for (const change of note.changes) {
        if (!updates.has(change.clipId)) updates.set(change.clipId, []);
        updates.get(change.clipId).push(layer);
      }
    }
    const steps = p.clips.map((clip, index) => {
      const flow = isSceneClip(clip), character = characters.get(clip.characterId);
      let row = scriptRows.get(clip.id), step = scriptSteps.get(clip.id);
      if (!row) {
        row = node('button', 'script-row', [node('span', 'script-thumbnail'), node('span', 'script-index'),
          node('span', 'script-entry', [node('strong', 'script-title'), node('span', 'script-excerpt'), node('span', 'script-badges')])]);
        row.type = 'button'; row.dataset.speechId = clip.id;
        row.querySelector('.script-index').setAttribute('aria-hidden', 'true');
        row.addEventListener('click', () => selectSpeech(clip.id));
        row.addEventListener('keydown', event => {
          if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault(); event.stopPropagation();
          const clips = project().clips, index = clips.findIndex(item => item.id === clip.id);
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? clips.length - 1 : Math.max(0, Math.min(clips.length - 1, index + (event.key === 'ArrowUp' ? -1 : 1)));
          selectSpeech(clips[next].id);
          scriptRows.get(clips[next].id)?.focus({ preventScroll: true });
        });
        scriptRows.set(clip.id, row);
        const rails = node('div', 'script-audio-rails', Object.keys(SCRIPT_AUDIO_TRACKS).map(track => {
          const lane = node('div', 'script-audio-lane');
          lane.dataset.track = track;
          return lane;
        }));
        step = node('div', 'script-step', [node('div', 'script-scenery-lane'), row, rails]);
        scriptSteps.set(clip.id, step);
      }
      row.classList.toggle('script-flow', flow); row.classList.toggle('script-speech', !flow);
      row.classList.toggle('is-selected', clip.id === selected?.id);
      step.classList.toggle('is-selected', clip.id === selected?.id);
      row.dataset.index = String(index + 1);
      row.dataset.sceneType = flow ? clip.sceneType : '';
      row.querySelector('.script-index').textContent = String(index + 1).padStart(2, '0');
      refreshThumbnail(row, clip, character, assets, avatars, expressionFor(clip, clip.id === selected?.id));
      refreshScriptRow(row, clip, character);
      row.setAttribute('aria-current', String(clip.id === selected?.id));
      row.tabIndex = clip.id === selected?.id ? 0 : -1;
      if (clip.scenery) { sceneryId = clip.id; sceneryName = clip.scenery.name; }
      const lane = step.querySelector('.script-scenery-lane');
      lane.classList.toggle('is-active-scenery', sceneryId === selectedScenery);
      lane.title = sceneryName;
      refreshScriptMarker(clip, index, updates.get(clip.id) || []);
      return step;
    });
    const ids = p.clips.map(clip => clip.id), liveIds = new Set(ids);
    if (ids.length !== scriptOrder.length || ids.some((id, index) => id !== scriptOrder[index])) list.replaceChildren(...steps);
    for (const id of scriptRows.keys()) if (!liveIds.has(id)) { scriptRows.delete(id); scriptSteps.delete(id); }
    scriptOrder = ids;
    refreshAudioRails(p);
    if (focused) scriptRows.get(focused)?.focus({ preventScroll: true });
    list.scrollTop = scroll;
    if (selected?.id !== listedId) scriptRows.get(selected?.id)?.scrollIntoView({ block: 'nearest' });
    listedId = selected?.id || '';
  }

  function refreshAudioRails(p) {
    const spans = audioSpans(p, { includeSilent: true }).filter(span => span.layer.type === 'audio');
    if (!spans.length) {
      for (const lane of list?.querySelectorAll('.script-audio-lane[data-ranges]') || []) {
        lane.removeAttribute('data-ranges');
        lane.replaceChildren();
      }
      return;
    }
    const tracks = Object.keys(SCRIPT_AUDIO_TRACKS).map(track => spans.filter(({ layer }) => scriptAudioTrack(layer) === track));
    for (const { clip, start, end } of timeline(p)) {
      const rails = scriptSteps.get(clip.id)?.lastElementChild;
      if (!rails || end <= start) continue;
      for (const [index, lane] of [...rails.querySelectorAll('.script-audio-lane')].entries()) {
        const track = lane.dataset.track;
        const slices = tracks[index].filter(span => span.start < end && start < span.end).map(span => ({
          id: span.layer.id,
          label: `${SCRIPT_AUDIO_TRACKS[track]} · ${span.layer.name} · ${audioRangeLabel(span)}`,
          top: Math.max(0, (span.start - start) / (end - start) * 100),
          bottom: Math.max(0, (end - span.end) / (end - start) * 100),
          startsHere: span.start >= start,
          endsHere: span.end <= end,
          night: Boolean(span.layer.audioEdit?.throughNight),
          autoStop: Boolean(span.layer.audioEdit?.stopAtDaybreak),
          silent: span.layer.hidden || span.layer.volume === 0,
        }));
        const key = JSON.stringify(slices);
        if (lane.dataset.ranges === key) continue;
        lane.dataset.ranges = key;
        lane.replaceChildren(...slices.map(slice => {
          const marker = node('button', 'script-audio-range');
          marker.type = 'button'; marker.dataset.audioId = slice.id;
          const instructions = slice.night ? '拖到另一晚，拉两端微调'
            : slice.autoStop ? '拖动改起点，拉下端可提前结束' : '上下拖动时段，拉两端调整长度';
          marker.title = `${slice.label}\n${instructions}。Alt 临时关闭吸附。`;
          marker.setAttribute('aria-label', `编辑 ${slice.label}${slice.silent ? ' · 已静音' : ''}`);
          marker.tabIndex = slice.startsHere ? 0 : -1;
          marker.classList.toggle('is-muted', slice.silent);
          marker.classList.toggle('is-short', 100 - slice.top - slice.bottom < 14);
          marker.style.top = `${slice.top}%`;
          marker.style.bottom = `${slice.bottom}%`;
          marker.classList.toggle('auto-end', slice.autoStop && slice.endsHere);
          for (const [edge, visible, label] of [['start', slice.startsHere, '调整开始时间'], ['end', slice.endsHere, '调整结束时间']]) {
            if (!visible) continue;
            const grip = node('span', 'script-audio-grip');
            grip.dataset.audioEdge = edge;
            grip.title = label;
            grip.setAttribute('aria-hidden', 'true');
            marker.append(grip);
          }
          marker.onclick = () => ctx.editAudio?.(track, slice.id, clip.id);
          return marker;
        }));
      }
    }
  }

  function refreshScriptMarker(clip, index, changedNotes) {
    const lane = scriptSteps.get(clip.id)?.querySelector('.script-scenery-lane');
    if (!lane) return;
    const boundary = !!clip.scenery || index === 0;
    const sceneryKey = JSON.stringify([boundary, clip.scenery?.name, index, changedNotes.map(item => [item.id, item.name])]);
    if (lane.dataset.marker === sceneryKey) return;
    lane.dataset.marker = sceneryKey;
    lane.classList.toggle('is-boundary', boundary);
    if (boundary) {
      const sceneryName = clip.scenery?.name || '当前布景';
      const label = node(clip.scenery ? 'button' : 'span', 'script-scenery-label', sceneryName);
      if (clip.scenery) {
        label.type = 'button'; label.disabled = !ctx.editScenery;
        label.setAttribute('aria-label', `编辑场景「${sceneryName}」，从第 ${index + 1} 段起`);
        label.addEventListener('click', () => ctx.editScenery?.(clip.id));
      }
      lane.replaceChildren(label);
    } else lane.replaceChildren();
    if (changedNotes.length) {
      const marker = button('笔记更新', () => {
        selectNote(clip.id, changedNotes[0]);
      }, '', 'note-change-marker');
      marker.title = changedNotes.map(item => item.name).join('、');
      marker.setAttribute('aria-label', `第 ${index + 1} 段更新笔记：${marker.title}`);
      lane.append(marker);
    }
  }

  function refreshThumbnail(row, clip, character, assets, avatars, expressionId) {
    const flow = isSceneClip(clip);
    const { assetId } = resolvePortrait(character, expressionId);
    const asset = assets.get(assetId) || assets.get(avatars.get(character?.name));
    const key = JSON.stringify([flow, clip.sceneType, character?.name, asset?.type, asset?.name]);
    const thumbnail = row.querySelector('.script-thumbnail');
    if (thumbnail.dataset.source === key && thumbnail.avatarSource === asset?.src) return;
    thumbnail.dataset.source = key;
    thumbnail.avatarSource = asset?.src;
    thumbnail.className = `script-thumbnail ${flow ? 'script-flow-icon' : 'script-avatar'}`;
    thumbnail.title = asset?.name || '';
    thumbnail.setAttribute('aria-hidden', 'true');
    thumbnail.replaceChildren(flow ? glyph(Object.hasOwn(flowNames, clip.sceneType) ? clip.sceneType : 'custom')
      : character ? node('span', 'script-avatar-fallback', [...character.name][0] || '人') : glyph('clip'));
    if (flow || asset?.type !== 'image') return;
    let source;
    try { source = assetURL(asset.src); } catch { /* Invalid media leaves the local placeholder visible. */ }
    if (!source) return;
    const image = node('img');
    image.alt = ''; image.loading = 'lazy'; image.decoding = 'async'; image.src = source;
    image.addEventListener('error', () => { image.hidden = true; });
    thumbnail.append(image);
  }

  function refreshScriptRow(row, clip, character) {
    const flow = isSceneClip(clip), title = flow ? flowLabel(clip) : character?.name || '旁白';
    const excerpt = flow ? flowSummary(clip) : railText(clip.text) || '输入发言…';
    if (row.querySelector('.script-title').textContent !== title) row.querySelector('.script-title').textContent = title;
    if (row.querySelector('.script-excerpt').textContent !== excerpt) row.querySelector('.script-excerpt').textContent = excerpt;
    const badges = row.querySelector('.script-badges');
    if (badges) {
      const hasReply = !flow && clip.reply && (clip.reply.speaker?.trim() || clip.reply.text?.trim() || clip.reply.portraitId);
      const cueCount = !flow ? (clip.cues?.length || 0) : 0;
      const badgeKey = `${hasReply ? 'R' : ''}:${cueCount}`;
      if (badges.dataset.badgeKey !== badgeKey) {
        badges.dataset.badgeKey = badgeKey;
        const pills = [];
        if (hasReply) {
          const pill = node('small', 'script-badge', '引用');
          pill.dataset.badge = 'reply';
          pills.push(pill);
        }
        if (cueCount > 0) {
          const pill = node('small', 'script-badge', `停顿×${cueCount}`);
          pill.dataset.badge = 'cue';
          pills.push(pill);
        }
        badges.replaceChildren(...pills);
      }
    }
    row.title = `${title}\n${excerpt}`;
    row.setAttribute('aria-label', `第 ${row.dataset.index} 段，${title}，${excerpt}`);
  }

  function refreshClip(project, clip, showNotes) {
    const row = scriptRows.get(clip?.id);
    if (row && clip) refreshScriptRow(row, clip, project.characters.find(c => c.id === clip.characterId));
    if (showNotes && clip) {
      const changedNotes = project.layers.filter(layer => layer.type === 'text' && layer.id !== 'village-final-day'
        && noteDefinition(layer)?.changes.some(change => change.clipId === clip.id));
      refreshScriptMarker(clip, project.clips.indexOf(clip), changedNotes);
    }
    if (clip && project.layers.some(layer => layer.type === 'audio')) refreshAudioRails(project);
  }

  function updateTime() {
    const { clip, localTime } = frameAt(project(), ctx.getTime());
    const id = clip?.id, step = scriptSteps.get(id), playing = Boolean(ctx.isPlaying?.());
    if (id !== playingId) {
      const previous = scriptRows.get(playingId), current = scriptRows.get(id);
      previous?.classList.toggle('is-playing', false);
      current?.classList.toggle('is-playing', true);
      previous?.setAttribute('aria-description', '');
      current?.setAttribute('aria-description', '当前回放片段');
      scriptSteps.get(playingId)?.classList.toggle('is-playing', false);
      step?.classList.toggle('is-playing', true);
      if (step) step.querySelector('.script-audio-rails').append(playhead);
      else playhead.remove();
      onPlayingClip(id);
    }
    if (step) playhead.style.top = `${Math.min(100, localTime / (clipDuration(clip) || 1) * 100)}%`;
    if (playing && (!wasPlaying || id !== playingId)) step?.scrollIntoView({ block: 'nearest' });
    if (playing !== wasPlaying) list?.classList.toggle('is-following-playback', playing);
    playingId = id;
    wasPlaying = playing;
  }

  function reset() {
    cancelAudioDrag?.();
    list?.replaceChildren();
    scriptRows.clear();
    scriptSteps.clear();
    scriptOrder = [];
    listedId = '';
    playingId = undefined;
  }

  return { render, refreshClip, updateTime, reset };
}
