import { defineElement } from '@dsi-icl/vizzy-sdk';

export default defineElement(({ col = 0, row = 0, layout }) => {
    if (!layout) throw Error('Open this example on a wall screen.');
    const { columns, rows, screenWidth, screenHeight } = layout;

    // The top-left screen is (0, 0). X increases rightwards and Y downwards.
    const left = col * screenWidth;
    const top = row * screenHeight;
    const wallWidth = columns * screenWidth;
    const wallHeight = rows * screenHeight;

    // Allocate only this screen. CSS scales the same logical pixels in a smaller preview.
    const canvas = document.createElement('canvas');
    canvas.width = screenWidth;
    canvas.height = screenHeight;
    canvas.style.cssText = 'display:block;width:100vw;height:100vh';
    const g = canvas.getContext('2d')!;
    const unit = Math.min(screenWidth / 16, screenHeight / 9);
    g.fillStyle = '#071728';
    g.fillRect(0, 0, screenWidth, screenHeight);

    // Draw in wall coordinates. All four screens draw the same rings at the wall centre.
    g.save();
    g.translate(-left, -top);
    g.lineWidth = unit / 18;
    for (let i = 1; i <= 6; i++) {
        g.strokeStyle = i === 4 ? '#4ce5cb' : '#245073';
        g.beginPath();
        g.arc(wallWidth / 2, wallHeight / 2, i * unit, 0, 2 * Math.PI);
        g.stroke();
    }
    g.restore();

    // Back in local coordinates, label each screen independently.
    const x = screenWidth / 2;
    const y = screenHeight / 2;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#4ce5cb';
    g.font = 'bold ' + unit * 0.34 + 'px monospace';
    g.fillText(
        'WALL  /  ' + columns + ' x ' + rows + '  /  ' + wallWidth + ' x ' + wallHeight + ' px',
        x,
        y - 1.35 * unit
    );
    g.fillStyle = '#f0f7ff';
    g.font = 'bold ' + unit * 0.86 + 'px monospace';
    g.fillText('col ' + col + '   row ' + row, x, y);
    g.fillStyle = '#adc9e4';
    g.font = unit * 0.4 + 'px monospace';
    g.fillText('Origin (' + left + ', ' + top + ') px', x, y + 1.2 * unit);
    g.fillText('Tile ' + screenWidth + ' x ' + screenHeight + ' px', x, y + 1.85 * unit);
    return canvas;
});
