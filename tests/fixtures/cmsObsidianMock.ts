export class TFile { extension = 'md'; stat = { size: 10 }; constructor(public path: string) {} }
export class FileSystemAdapter { getBasePath(): string { return ''; } }
export const Platform = { isDesktopApp: false };
export const parseYaml = JSON.parse;
export const stringifyYaml = (value: unknown) => JSON.stringify(value);
