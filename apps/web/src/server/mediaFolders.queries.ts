import { queryOptions } from '@tanstack/react-query';

import { $listMediaFolders } from './mediaFolders.fns';

/** Folders of a library: a project id, or PUBLIC_ASSET_PROJECT_ID for shared media. */
export const mediaFoldersQueryOptions = (library: string) =>
    queryOptions({
        queryKey: ['media-folders', library],
        queryFn: () => $listMediaFolders({ data: { library } })
    });
