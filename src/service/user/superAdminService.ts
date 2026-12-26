import { Context } from "hono";
import { StandardServerResult } from "@/model/util/hono";
import { buildStandardServerResponse, businessStatusCode } from "@/util/hono";
import { getPrismaClient } from "@/lib/prisma";
import { SetSuperAdminRequestPayload } from "@/model/user/superAdmin";

export const setAdminParser = (data: any): StandardServerResult<SetSuperAdminRequestPayload | null> => {
    if (!data || typeof data.username !== 'string' || !data.username.trim()) {
        return buildStandardServerResponse(
            false,
            'Missing username',
            null,
            null,
            businessStatusCode.BAD_REQUEST
        );
    }
    return buildStandardServerResponse(
        true,
        'Parse request payload successfully',
        {
            username: data.username.toString()
        },
        null,
        businessStatusCode.OK
    );
}

export const setAdminService = async (c: Context, data: SetSuperAdminRequestPayload): Promise<StandardServerResult<null>> => {
    try {
        const { username } = data;
        const { count } = await getPrismaClient(c.env).user.updateMany({
            where: { username },
            data: { isAdmin: true },
        });
        if (!count) {
            return buildStandardServerResponse(
                false, 'User not found', null, null, businessStatusCode.NOT_FOUND
            );
        }
        return buildStandardServerResponse(
            true,
            'Admin status set successfully',
            null,
            null,
            businessStatusCode.OK
        );
    } catch {
        return buildStandardServerResponse(
            false,
            'Error setting admin status',
            null,
            null,
            businessStatusCode.INTERNAL_SERVER_ERROR
        );
    }
}
