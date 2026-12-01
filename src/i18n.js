// The page declares the editor language. Project text and log syntax keep their original language.
const zh = {
  saveProject: {
    saved: name => '已保存到 ' + name,
    downloaded: '已生成工程文件。迁移时请一并复制 Workspace。',
    missingTitle: '工程已保存，以下素材未找到',
    missingPaths: '缺失的素材路径',
    restoreFiles: '请将缺少的文件放回 Workspace 中列出的位置。',
    close: '关闭',
    failed: reason => '保存失败，当前工程已保留。' + reason,
  },
  scriptImport: {
    title: '批量写入发言 / 导入人狼 Log',
    guidance: '每行写「姓名：台词」，或直接导入完整多日人狼 Log（自动生成发言、引用卡、投票票表、处刑与晨间死讯、夜间换景及富文本公开记录）。确认后插在当前段后，可撤销。',
    example: name => name + '：这里写发言。',
    defaultExample: '旁白：\n晚上好呀，大家都到齐了吗？',
    placeholder: '支持粘贴单句「姓名：台词」或完整多日人狼 Log（含 第N日、系统公告、回复引用、投票与处刑、夜间频道、公开占灵猎列表）。',
    autoCreateCharacters: '自动补齐角色并匹配立绘库',
    includeNightChannels: '包含夜间频道（人狼 / 共有）',
    syncPublicNotes: '同步公开占灵猎记录到笔记板',
    autoPauses: '长句标点自动插入微停顿',
    files: '选择本地 Log 文件 (.md / .txt)…',
    filesRead: names => `已读取 ${names.length} 份文件（${names.join('、')}），点击「插入发言」即可生成脚本。`,
    fileError: message => '读取文件失败：' + message,
    sample: '载入工作区 Replay 示例',
    sampleLoading: '正在读取工作区 Replay 示例…',
    sampleError: '未能读取示例 Replay 日志。',
    sampleMissing: '未找到示例日志文件。',
    sampleReady: names => `已载入示例（${names.join(' ~ ')}），点击「插入发言」一键导入整局。`,
    cancel: '取消',
    insert: '插入发言',
    empty: '请先粘贴发言。',
    projectChanged: '工程已切换，请重新打开。',
    imported: ({ addedClips, voteRounds, replyCount }) => `已导入 ${addedClips} 段脚本${voteRounds ? `、${voteRounds} 轮投票` : ''}${replyCount ? `、${replyCount} 张引用卡` : ''}。`,
  },
};

const en = {
  saveProject: {
    saved: name => 'Saved to ' + name,
    downloaded: 'Project downloaded. Copy the Workspace folder when moving to another computer.',
    missingTitle: 'Project saved with missing assets',
    missingPaths: 'Missing asset paths',
    restoreFiles: 'Restore these files at the listed paths inside Workspace.',
    close: 'Close',
    failed: reason => 'Could not save the project. Your work is still open. ' + reason,
  },
  scriptImport: {
    title: 'Insert speeches or import a game log',
    guidance: 'Enter one “name: speech” per line, or paste a multi-day game log. The importer creates speeches, replies, ballots, executions, morning announcements, night scenes and public notes. It inserts them after the selected clip. You can undo the import.',
    example: name => name + ': Enter speech here.',
    defaultExample: '旁白：\nWelcome, everyone.',
    placeholder: 'Paste dialogue or a game log with 第N日 headers. Keep the original log section names.',
    autoCreateCharacters: 'Add missing characters and match library portraits',
    includeNightChannels: 'Include wolf and shared night channels',
    syncPublicNotes: 'Copy public role records to the notes board',
    autoPauses: 'Pause briefly at punctuation in long sentences',
    files: 'Choose log files (.md / .txt)…',
    filesRead: names => `Files loaded: ${names.join(', ')}. Choose “Insert speeches” to continue.`,
    fileError: message => 'Could not read the files: ' + message,
    sample: 'Load workspace sample',
    sampleLoading: 'Reading the workspace sample…',
    sampleError: 'Could not read the sample game log.',
    sampleMissing: 'No sample log files were found.',
    sampleReady: names => `Loaded ${names.join(' – ')}. Choose “Insert speeches” to import the game.`,
    cancel: 'Cancel',
    insert: 'Insert speeches',
    empty: 'Paste a speech first.',
    projectChanged: 'The project has changed. Reopen the import dialog.',
    imported: ({ addedClips, voteRounds, replyCount }) => `Imported clips: ${addedClips}. Voting rounds: ${voteRounds}. Reply cards: ${replyCount}.`,
  },
};

const catalogs = { en, zh };

export function uiMessages(locale = globalThis.document?.documentElement.lang) {
  const language = String(locale || '').toLowerCase().split('-')[0];
  return Object.hasOwn(catalogs, language) ? catalogs[language] : zh;
}
