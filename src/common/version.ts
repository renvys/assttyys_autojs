const CURRENT_VERSION = '20261030_01';

export interface VersionItem {
	version: string;
	desc: string;
}

let cachedVersionList: VersionItem[] | null = null;

export function getVersionList(): VersionItem[] {
	if (cachedVersionList !== null) return cachedVersionList;
	try {
		if (typeof files !== 'undefined' && files && typeof files.cwd === 'function') {
			const raw = files.read(files.cwd() + '/assets/data/versionList.json');
			if (raw) {
				const parsed = JSON.parse(raw);
				if (Array.isArray(parsed) && parsed.length > 0) {
					cachedVersionList = parsed;
					return cachedVersionList;
				}
			}
		}
	} catch (e) {
		console.error('[version] 读取 versionList.json 失败:', e);
	}
	cachedVersionList = [{ version: CURRENT_VERSION, desc: '' }];
	return cachedVersionList;
}

export default CURRENT_VERSION;
