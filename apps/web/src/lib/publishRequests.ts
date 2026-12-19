import { hasPermission, type Account } from '@repo/db/permissions';

/**
 * *Ask to publish* (decision 40): an editor who may not publish asks the people who may —
 * operators, administrators and trusted publishers — with a link to the project's versions.
 * The request changes nothing; one of them publishes.
 */

export type PublishRequest = {
    projectId: string;
    projectName: string;
    format: string;
    version: string | null;
    from: { email: string; name?: string | null };
};

export type PublishRequestPerson = Account & {
    email: string;
    name?: string | null;
    banned?: boolean | null;
};

/** Everyone who may publish, except the person asking and accounts that are banned. */
export function publishRequestRecipients(people: PublishRequestPerson[], from: string): string[] {
    return people
        .filter((p) => !p.banned && p.email !== from && hasPermission(p, 'project.publish'))
        .map((p) => p.email);
}

const escape = (text: string) =>
    text.replace(
        /[&<>"']/g,
        (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!
    );

export function publishRequestMail(request: PublishRequest, origin: string) {
    const who = request.from.name?.trim() || request.from.email;
    const what = request.version ? request.version + ' of ' : '';
    const link = new URL(
        '/quarry/projects/' + encodeURIComponent(request.projectId) + '/versions',
        origin
    ).href;
    return {
        subject: `${who} asks you to publish ${request.projectName}`,
        html:
            `<p>${escape(who)} (${escape(request.from.email)}) asks you to publish ` +
            `${escape(what)}<strong>${escape(request.projectName)}</strong> ` +
            `for ${escape(request.format)}.</p>` +
            `<p>Publishing puts it in the Gallery. <a href="${escape(link)}">Open its versions</a> ` +
            `to review and publish it.</p>`
    };
}
