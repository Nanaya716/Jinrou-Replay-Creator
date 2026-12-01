import { insertScene, isSceneClip, tallyVotes, scenePreviewTime } from '../model.js';
import { rosterState } from '../roster.js';
import { isVillageProject } from '../village-kit.js';
import { node, field, select } from './controls.js';

export const voteSummary = clip => tallyVotes(clip.ballots).counts.map(({ target, votes }) => `${target}　${votes} 票`).join('　·　');

export function appendBallots(votes, clip, edit, project, { button, iconButton, textArea }) {
  const id = clip.id;
  if (project.layers.some(layer => rosterState(project, layer, id) === 'alive' && layer.name.trim())) {
    votes.append(button('带入存活玩家', () => edit('带入存活玩家', (item, p) => {
      const names = new Set((item.ballots || []).map(ballot => ballot.voter.trim()));
      for (const layer of p.layers) {
        const name = layer.name.trim();
        if (name && rosterState(p, layer, id) === 'alive' && !names.has(name)) {
          (item.ballots ||= []).push({ voter: name, target: '' });
          names.add(name);
        }
      }
    }), 'users'));
  }
  const rosterNames = isVillageProject(project)
    ? project.layers.filter(layer => layer.roster).map(layer => layer.name)
    : null;
  (clip.ballots || []).forEach((ballot, i) => {
    const inputs = [['voter', '投票人'], ['target', '投给']].map(([key, label]) => {
      const inputKey = `ballot-${key}-${i}`;
      const update = value => edit('修改选票', item => {
        item.ballots[i][key] = value;
      }, !rosterNames, clip.tallyAt);
      if (rosterNames) {
        const names = [...new Set([...rosterNames, ballot[key]].filter(Boolean))];
        const options = [['', '请选择…'], ...names.map(name => [name, name])];
        return field(label, select(options, ballot[key], update, inputKey));
      }
      const input = textArea(ballot[key], update, inputKey, 1);
      input.maxLength = 200;
      return field(label, input);
    });
    votes.append(node('div', 's-ballot-row', [...inputs,
      iconButton('删除第 ' + (i + 1) + ' 张票', () => edit('删除选票', item => item.ballots.splice(i, 1)), 'trash')]));
  });
  votes.append(button('加一张票', () => edit('添加选票', item => { (item.ballots ||= []).push({ voter: '', target: '' }); }), 'plus'),
    node('output', 's-vote-total', voteSummary(clip)),
    node('p', 's-font-note', '同一人记了多次时，只计最后一张填完整的票。'));
}

export function renderVoteEditor(clip, project, controls, { editClip, preview, commit, choose, addSpeech }) {
  const { button, textArea } = controls;
  const id = clip.id;
  const still = at => ({ seconds: scenePreviewTime(clip, at) });
  const edit = (label, mutate, keepInput = false, at = clip.tallyAt) =>
    editClip(id, label, mutate, { keepInput, position: still(at) });
  const content = node('div', 's-editor s-scene-editor s-preset-scene');
  const votes = node('section', 's-ballots', [node('h3', '', '逐人记票')]);
  appendBallots(votes, clip, edit, project, controls);
  content.append(votes);
  const highlight = textArea(clip.executionTarget || '', value => edit('标红投票行', item => {
    item.executionTarget = value;
    if (value.trim()) delete item.tieText;
  }, true), 'execution-target', 1);
  highlight.maxLength = 200;
  const tieInput = textArea(clip.tieText || '', value => edit('设置平票提示', item => {
    if (value.trim()) { item.tieText = value; item.executionTarget = ''; }
    else delete item.tieText;
  }, true), 'vote-tie-text', 1);
  tieInput.maxLength = 200;
  tieInput.placeholder = '平票时填写，如：1次平票（留空表示正常处刑）';
  const tieNumber = voteRound(project.clips, id);
  const voteActions = node('div', 's-pause-actions', [
    button(`标记为 ${tieNumber}次平票`, () => edit('标记平票', item => {
      item.tieText = `${tieNumber}次平票`;
      item.executionTarget = '';
    }), '', 's-vote-tie-btn'),
    button('再加一轮投票', () => {
      let nextClipId = '';
      const ok = commit('添加平票重投', target => {
        const current = target.clips.find(item => item.id === id);
        if (!current) return;
        if (!current.tieText?.trim() && !current.executionTarget?.trim()) current.tieText = `${tieNumber}次平票`;
        const nextVote = insertScene(target, id, 'vote');
        nextVote.title = `${current.title || '投票结果'}（重投）`;
        nextVote.ballots = (current.ballots || []).map(b => ({ voter: b.voter, target: '' }));
        nextClipId = nextVote.id;
      });
      if (ok !== false && nextClipId) choose(nextClipId);
    }, 'plus'),
  ]);
  content.append(
    field('被处刑者（投票动画中由白转红，可留空）', highlight),
    field('平票提示（可选，显示在票表下方）', tieInput),
    voteActions,
    button('预览计票动画', () => preview(id, still(clip.tallyAt)), 'play'),
  );
  content.append(node('p', 's-font-note', '黑底居中票表；被处刑者行将在公布中途由白转红。平票时填写「x次平票」并可再加一轮投票。'));
  content.append(button('接下一句', () => addSpeech(), 'plus', 's-add s-next-speech'));
  return content;
}

function voteRound(clips, currentId) {
  const current = clips.findIndex(clip => clip.id === currentId);
  let round = 1;
  for (let index = current - 1; index >= 0; index--) {
    if (!isSceneClip(clips[index]) || clips[index].sceneType !== 'vote') break;
    round++;
  }
  return round;
}
