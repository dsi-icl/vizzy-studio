import '@tanstack/react-start/server-only';
import { createSmtpTransport } from '@repo/auth/smtp';
import { getSmtpConfig } from '@repo/db/config';
import { env } from '@repo/env';

import {
    publishRequestMail,
    publishRequestRecipients,
    type PublishRequest,
    type PublishRequestPerson
} from '~/lib/publishRequests';
import { collections } from '~/server/collections';

const recent = new Map<string, number>();
const REPEAT_MS = 10 * 60 * 1000;

/** Sends the request; the same person asks about the same project at most once in ten minutes. */
export async function sendPublishRequest(request: PublishRequest) {
    const key = request.from.email + '/' + request.projectId;
    const last = recent.get(key);
    if (last && Date.now() - last < REPEAT_MS)
        throw new Error('You asked a few minutes ago. They have your request.');
    const smtp = await getSmtpConfig();
    if (!smtp) throw new Error('Vizzy cannot send email yet. Ask an administrator to set it up.');
    const people = await collections.users
        .find({}, { projection: { email: 1, name: 1, role: 1, trustedPublisher: 1, banned: 1 } })
        .toArray();
    const to = publishRequestRecipients(people as PublishRequestPerson[], request.from.email);
    if (!to.length) throw new Error('Nobody here may publish yet. Ask an administrator.');
    const mail = publishRequestMail(request, env.VITE_BASE_URL);
    const transport = await createSmtpTransport(smtp);
    // One message each, so nobody sees the other recipients' addresses.
    for (const address of to) await transport.sendMail({ from: smtp.from, to: address, ...mail });
    recent.set(key, Date.now());
    return { asked: to.length };
}
