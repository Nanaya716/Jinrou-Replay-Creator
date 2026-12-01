import { MAX_SECONDS } from './project-format.js';
import { color, fail, number, object, string } from './validation/fields.js';

const DEFAULT_SCENE_PRESETS = {
  vote: {
    promptDuration: 4, tallyDuration: 4.5, prompt: '白天的讨论时间到此结束，请投票决定要处死的人。', title: '投票结果',
    background: '#000000', color: '#ffffff', fontScale: 1,
  },
  execution: {
    duration: 4.5, blackoutDuration: 2, wording: '{name} 被处刑了。', background: '#000000',
    color: '#ffffff', fontScale: 1, portraitScale: 1, portraitX: 0.5, grayscale: true,
  },
};

export function scenePresets(project) {
  const presets = structuredClone(project.scenePresets || DEFAULT_SCENE_PRESETS);
  for (const stage of ['vote', 'execution']) for (const key of ['background', 'color', 'fontScale', 'portraitScale', 'portraitX', 'grayscale']) {
    if (key in DEFAULT_SCENE_PRESETS[stage]) presets[stage][key] = DEFAULT_SCENE_PRESETS[stage][key];
  }
  return presets;
}

export function validateScenePresets(presets) {
  object(presets, 'scenePresets', ['vote', 'execution']);
  for (const [type, defaults] of Object.entries(DEFAULT_SCENE_PRESETS)) {
    const preset = presets[type], path = `scenePresets.${type}`;
    object(preset, path, Object.keys(defaults));
    const durations = type === 'vote' ? ['promptDuration', 'tallyDuration'] : ['duration', 'blackoutDuration'];
    for (const key of durations) number(preset[key], `${path}.${key}`, key === 'blackoutDuration' ? 0 : 0.1, MAX_SECONDS);
    for (const key of ['background', 'color']) color(preset[key], `${path}.${key}`);
    number(preset.fontScale, `${path}.fontScale`, 0.25, 3);
    if (type === 'vote') {
      string(preset.prompt, `${path}.prompt`, 20_000);
      string(preset.title, `${path}.title`, 200);
      if (preset.promptDuration + preset.tallyDuration > MAX_SECONDS) fail(path, '总时长过长');
    } else {
      string(preset.wording, `${path}.wording`, 19_800);
      number(preset.portraitScale, `${path}.portraitScale`, 0.1, 2);
      number(preset.portraitX, `${path}.portraitX`, 0, 1);
      if (typeof preset.grayscale !== 'boolean') fail(`${path}.grayscale`, '应为布尔值');
      if (preset.duration + preset.blackoutDuration > MAX_SECONDS) fail(path, '总时长过长');
    }
  }
  return presets;
}

export function applyScenePresets(project, clips = project.clips.filter(clip => clip.sceneStyle === 'preset')) {
  const presets = scenePresets(project);
  for (const clip of clips) {
    const preset = presets[clip.sceneType];
    if (clip.sceneType === 'vote') {
      Object.assign(clip, {
        duration: preset.promptDuration + preset.tallyDuration,
        tallyAt: preset.promptDuration, text: preset.prompt, title: preset.title,
      });
    } else {
      Object.assign(clip, { duration: preset.duration + preset.blackoutDuration, text: preset.wording });
      if (preset.blackoutDuration) clip.blackoutAt = preset.duration;
      else delete clip.blackoutAt;
    }
  }
}
