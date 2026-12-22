/** Filing metadata only: folders never relocate stored files or change invoice links. */
export type DocumentFolderSelection =
  | { kind: "root" }
  | { kind: "all" }
  | { kind: "unfiled" }
  | { kind: "folder"; id: number; name: string };

export type DocumentFolderTotals = { fileCount: number; sizeBytes: number; subfolderCount?: number };
export type DocumentFolder = DocumentFolderTotals & {
  id: number;
  parentId?: number | null;
  clientId?: number | null;
  clientName?: string | null;
  name: string;
  createdAt: string;
  updatedAt: string;
  canRename: boolean;
  canDelete?: boolean;
};
export type DocumentFoldersResponse = {
  folders: DocumentFolder[];
  total: number;
  page: number;
  pageSize: number;
  breadcrumbs?: { id: number; name: string }[];
  summary: {
    all: DocumentFolderTotals;
    unfiled: DocumentFolderTotals;
    filed?: DocumentFolderTotals;
    pendingReview?: number;
    folderCount?: number;
  };
};
