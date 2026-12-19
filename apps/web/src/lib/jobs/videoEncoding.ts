// Every output-affecting option participates in the re-encode job identity.
export const videoEncoding = [
    '-c:v',
    'libx264',
    '-vf',
    'pad=ceil(iw/2)*2:ceil(ih/2)*2',
    '-pix_fmt',
    'yuv420p',
    '-preset',
    'fast',
    '-crf',
    '22',
    '-r',
    '60',
    // Quarter-second closed GOPs bound catch-up work after a wall seek.
    '-g',
    '15',
    '-keyint_min',
    '15',
    '-bf',
    '0',
    '-sc_threshold',
    '0',
    '-an',
    '-movflags',
    '+faststart'
] as const;
