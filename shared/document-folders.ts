/** Filing metadata only: folders never relocate stored files or change invoice links. */
export type DocumentFolderSelection =
  | { kind: "root" }
  | { kind: "all" }
  | { kind: "unfiled" }
  | { kind: "folder"; id: number; name: string };

export type DocumentFolderTotals = { fileCount: number; sizeBytes: number };
export type DocumentFolder = DocumentFolderTotals & {
  id: number;
  name: string;
  createdAt: string;
  updatedAt: string;
  canRename: boolean;
};
export type DocumentFoldersResponse = {
  folders: DocumentFolder[];
  total: number;
  page: number;
  pageSize: number;
  summary: { all: DocumentFolderTotals; unfiled: DocumentFolderTotals };
};
