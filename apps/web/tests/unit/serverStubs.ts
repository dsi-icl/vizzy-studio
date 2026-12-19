// Every export of the server modules unit tests replace: bun shares module mocks across the test
// files of a run, so a partial stand-in would break another file's imports.
const nothing = async () => {};

export const auditStub = () => ({
    logAudit: nothing,
    logAuditDenied: nothing,
    logAuditError: nothing,
    logAuditFailure: nothing,
    logAuditSuccess: nothing,
    buildAuditContext: () => ({})
});

export const uploadTokensStub = () => ({
    createUploadToken: nothing,
    revokeUploadToken: nothing,
    validateGrantDigest: nothing,
    validateUploadToken: nothing,
    grantDigest: (token: string) => token,
    uploadTransfers: {},
    uploadOwnerForRevocation: async () => null
});

/**
 * A stand-in for `~/server/collections` with both of its exports, `dbCol` and `collections`. A file
 * that replaces only one leaves later files of the run unable to import the other.
 */
export const collectionsStub = (parts: { dbCol?: object; collections?: object }) => ({
    dbCol: parts.dbCol ?? {},
    collections: parts.collections ?? {}
});
