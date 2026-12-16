export default function report(
    _input: unknown,
    _state: unknown,
    tasks: { Summary?: { votes: number } }
) {
    return tasks.Summary?.votes ?? 0;
}
