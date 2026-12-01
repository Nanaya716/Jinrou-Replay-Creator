import { copyProject, makeClip, pruneOrganization } from './model.js';
import { sceneryAssetId } from './scenery.js';
import { PSD_DATE_GROUP, rosterAliveCount, isRosterCount } from './roster.js';

export function newReplayFrom(project, clipId = '') {
  const next = copyProject(project);
  next.title = '未命名对局';
  next.layers = next.layers.filter(layer => !layer.clipId);
  for (const layer of next.layers) {
    if (layer.audioEdit?.caption) delete layer.audioEdit.caption;
    if (layer.sceneryBase) layer.assetId = sceneryAssetId(project, layer, clipId);
    if (layer.roster) {
      layer.roster.initial = 'alive'; layer.roster.changes = [];
      layer.assetId = layer.roster.alive || '';
    }
    if (layer.note) {
      layer.note.changes = [];
      if (layer.id === 'village-final-day') {
        if (layer.note.groupId !== PSD_DATE_GROUP) layer.text = '第 1 日';
      }
      else if (layer.note.part === 'body') { layer.text = ''; delete layer.rich; }
    }
  }
  const count = rosterAliveCount(next);
  for (const layer of next.layers) {
    if (isRosterCount(layer) && layer.rosterCount?.mode !== 'manual') layer.text = String(count);
    if (layer.rosterCount && typeof layer.rosterCount === 'object') layer.rosterCount.initial = count;
  }
  next.clips = [makeClip(next.characters[0]?.id || '')];
  return pruneOrganization(next);
}
