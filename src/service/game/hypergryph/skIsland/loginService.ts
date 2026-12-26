import { gameAccount, sklandCred, sklandIdentity } from '@/openapi/schemas';
import {
    skLandCredValidateAPI,
    skLandGameAccountsAPI,
    skLandGetCredAPI
} from "@/common/API/skLand";
import {
    Cred,
    SKLandAccountsRequestParams,
    SKLandGameAccount,
    SkLandCredValidateRequestParams,
    SkLandCredValidateResponse,
    SkLandGetCredRequestPayload
} from "@/model/game/hypergraph/skIsland/user";
import { StandardServerResult } from "@/model/util/hono";
import { buildStandardServerResponse, businessStatusCode } from "@/util/hono";

export const getCredParser = (data: any): StandardServerResult<SkLandGetCredRequestPayload | null> => {
    if (!data.code) {
        return buildStandardServerResponse(
            false,
            'Missing code',
            null,
            'Missing code in request payload',
            businessStatusCode.BAD_REQUEST,
        )
    }
    return buildStandardServerResponse(
        true,
        'Parse request payload successfully',
        {
            code: data.code.toString()
        },
        null,
        businessStatusCode.OK
    )
}

export const validateCredParser = (data: any): StandardServerResult<SkLandCredValidateRequestParams | null> => {
    if (!data.cred) {
        return buildStandardServerResponse(
            false,
            'Missing cred',
            null,
            'Missing cred in request payload',
            businessStatusCode.BAD_REQUEST
        )
    }
    return buildStandardServerResponse(
        true,
        'Parse request payload successfully',
        {
            cred: data.cred.toString()
        },
        null,
        businessStatusCode.OK
    )
}

export const getHypergryphGameAccountsParser = (data: any): StandardServerResult<SKLandAccountsRequestParams | null> => {
    if (!data.cred || !data.token) {
        return buildStandardServerResponse(
            false,
            'Missing cred or token',
            null,
            'Missing cred or token in request payload',
            businessStatusCode.BAD_REQUEST
        )
    }
    return buildStandardServerResponse(
        true,
        'Parse request payload successfully',
        {
            cred: data.cred.toString(),
            token: data.token.toString()
        },
        null,
        businessStatusCode.OK
    )
}

export const fetchSkLandCred = async (data: SkLandGetCredRequestPayload): Promise<StandardServerResult<Cred | null>> => {
    try {
        const res = await skLandGetCredAPI(data);
        if (res.code === 0) {
            return buildStandardServerResponse(
                true,
                'Get cred successfully',
                sklandCred.parse(res.data),
                null,
                businessStatusCode.OK
            )
        } else {
            return buildStandardServerResponse(
                false,
                'SKLand Get Cred Failed',
                null,
                'Upstream request failed',
                businessStatusCode.INTERNAL_SERVER_ERROR
            )
        }
    } catch {
        return buildStandardServerResponse(
            false,
            'SKLand Get Cred Error',
            null,
            'Upstream request failed',
            businessStatusCode.INTERNAL_SERVER_ERROR
        )
    }
}

export const fetchSkLandCredValidate = async (
    params: SkLandCredValidateRequestParams
): Promise<StandardServerResult<SkLandCredValidateResponse["data"] | null>> => {
    try {
        const res = await skLandCredValidateAPI(params);
        if (res.code === 0) {
            return buildStandardServerResponse(
                true,
                'Get cred successfully',
                sklandIdentity.parse(res.data),
                null,
                businessStatusCode.OK
            )
        } else {
            return buildStandardServerResponse(
                false,
                'SKLand Cred Validate Failed',
                null,
                'Upstream request failed',
                businessStatusCode.INTERNAL_SERVER_ERROR
            )
        }
    } catch {
        return buildStandardServerResponse(
            false,
            'SKLand Cred Validate Error',
            null,
            'Upstream request failed',
            businessStatusCode.INTERNAL_SERVER_ERROR
        )
    }
}

// Accept only lossless numeric identifiers. Null, fractions and unsafe integers
// must never become role selectors such as "null" or rounded account IDs.
function roleId(value: unknown) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? String(value) : value;
}

export const fetchSkLandGameAccounts = async (
    params: SKLandAccountsRequestParams
): Promise<StandardServerResult<SKLandGameAccount[] | null>> => {
    try {
        const res = await skLandGameAccountsAPI(params);
        if (res.code === 0) {
            const gameAccounts = res.data.list;
            const simpleAccounts: SKLandGameAccount[] = gameAccounts.flatMap(account => {
                if (account.appCode === 'arknights') {
                    return account.bindingList.filter(binding => !binding.isDelete).map(binding => ({
                        appCode: account.appCode,
                        nickName: binding.nickName,
                        uid: binding.uid,
                        gameId: binding.channelMasterId,
                        serverName: binding.channelName,
                    }));
                } else if (account.appCode === 'endfield') {
                    return account.bindingList.filter(binding => !binding.isDelete).flatMap(binding => {
                        const roles = binding.roles?.length ? binding.roles : binding.defaultRole ? [binding.defaultRole] : [];
                        return roles.map(role => ({
                            appCode: account.appCode,
                            nickName: role.nickname,
                            uid: role.roleId,
                            gameId: role.serverId,
                            serverName: role.serverName,
                        }));
                    });
                }
                return [];
            });

            return buildStandardServerResponse(
                true,
                'Get game accounts successfully',
                simpleAccounts.map(account => gameAccount.parse({
                    ...account, uid: roleId(account.uid), gameId: roleId(account.gameId),
                    serverName: typeof account.serverName === 'string' ? account.serverName : undefined,
                })),
                null,
                businessStatusCode.OK
            )
        } else {
            return buildStandardServerResponse(
                false,
                'SKLand Game Accounts Failed',
                null,
                'Upstream request failed',
                businessStatusCode.INTERNAL_SERVER_ERROR
            )
        }
    } catch {
        return buildStandardServerResponse(
            false,
            'SKLand Game Accounts Error',
            null,
            'Upstream request failed',
            businessStatusCode.INTERNAL_SERVER_ERROR
        )
    }
}


