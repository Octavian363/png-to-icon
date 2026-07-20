const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const sharp = require('sharp');
const archiver = require('archiver');
const pngToIco = require('png-to-ico');

const app = express();
const PORT = process.env.PORT || 3011;

// Middlewares
app.use(express.json());

// ASIGURĂ CALEA CORECTĂ PENTRU FOLDERUL PUBLIC ÎN ELECTRON
const publicDir = path.join(__dirname, 'public');
app.use(express.static(publicDir));

// STABILIREA DINAMICĂ A FOLDERELOR DE LUCRU (EVITĂ ERORILE DE SCRIERE ÎN EXE)
// În Electron, scriem fișierele temporare în folderul 'AppData' dedicat utilizatorului, ferit de restricții de permisiuni
let baseDir = __dirname;
if (process.versions.electron) {
    const { app: electronApp } = require('electron');
    baseDir = electronApp.getPath('userData');
}

const uploadsDir = path.join(baseDir, 'uploads');
const downloadsDir = path.join(baseDir, 'downloads');

if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });
if (!fs.existsSync(downloadsDir)) fs.mkdirSync(downloadsDir, { recursive: true });

// Multer Config
const upload = multer({ dest: uploadsDir });

// Bulletproof non-blocking cleanup helper for Windows
function safeUnlink(filePath) {
    setTimeout(() => {
        fs.unlink(filePath, (err) => {
            if (err) {
                console.log(`[Info] Temp file locked by Windows, will clean up later: ${path.basename(filePath)}`);
            } else {
                console.log(`[Success] Cleaned up temp file: ${path.basename(filePath)}`);
            }
        });
    }, 2000); // 2-second buffer to guarantee Sharp and Archiver completely let go of the file
}

// 1. Upload file endpoint
app.post('/upload', upload.single('image'), (req, res) => {
    if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded.' });
    }
    res.json({ jobId: req.file.filename });
});

// 2. Process and Convert Icons endpoint
app.post('/convert', async (req, res) => {
    const { jobId, sizes, tabConfig, serpConfig } = req.body;
    if (!jobId || !sizes || !Array.isArray(sizes)) {
        return res.status(400).json({ error: 'Missing process parameters.' });
    }

    const inputPath = path.join(uploadsDir, jobId);
    if (!fs.existsSync(inputPath)) {
        return res.status(404).json({ error: 'Uploaded file not found.' });
    }

    const jobDir = path.join(downloadsDir, jobId);
    fs.mkdirSync(jobDir, { recursive: true });

    const createdPngFiles = [];

    try {
        for (const size of sizes) {
            const config = size <= 32 ? tabConfig : serpConfig;
            let sharpImg = sharp(inputPath);

            // 1. Padding Logic
            if (config.padding && config.padding !== "0") {
                const padPercent = parseInt(config.padding) / 100;
                const innerSize = Math.round(size * (1 - padPercent));
                const borderSize = Math.round((size - innerSize) / 2);

                sharpImg = sharpImg.resize(innerSize, innerSize, {
                    fit: 'contain',
                    background: { r: 0, g: 0, b: 0, alpha: 0 }
                });

                sharpImg = sharpImg.extend({
                    top: borderSize,
                    bottom: borderSize,
                    left: borderSize,
                    right: borderSize,
                    background: { r: 0, g: 0, b: 0, alpha: 0 }
                });
            } else {
                sharpImg = sharpImg.resize(size, size, { fit: 'fill' });
            }

            // 2. Apply Custom Shape Mask
            if (config.shape && config.shape !== 'square') {
                let maskSvg = '';
                if (config.shape === 'circle') {
                    maskSvg = `<svg><circle cx="${size/2}" cy="${size/2}" r="${size/2}" fill="black"/></svg>`;
                } else if (config.shape === 'rounded') {
                    const radius = Math.round(size * 0.2);
                    maskSvg = `<svg><rect x="0" y="0" width="${size}" height="${size}" rx="${radius}" ry="${radius}" fill="black"/></svg>`;
                }

                if (maskSvg) {
                    sharpImg = sharpImg.composite([{
                        input: Buffer.from(maskSvg),
                        blend: 'dest-in'
                    }]);
                }
            }

            // 3. Apply Background Color
            if (config.background && config.background !== 'transparent') {
                let bgColor = { r: 255, g: 255, b: 255, alpha: 1 };
                
                if (config.background === 'black') {
                    bgColor = { r: 0, g: 0, b: 0, alpha: 1 };
                } else if (config.background === 'custom-white') {
                    bgColor = { r: 255, g: 255, b: 255, alpha: 1 };
                }

                sharpImg = sharpImg.flatten({ background: bgColor });
            }

            const outPath = path.join(jobDir, `${size}x${size}.png`);
            
            // Force clean memory allocation to release input file immediately
            const buffer = await sharpImg.png().toBuffer();
            fs.writeFileSync(outPath, buffer);
            
            createdPngFiles.push(outPath);
        }

        // Generate .ico if standard sizes (16, 32, 48) are selected
        const icoInputs = createdPngFiles.filter(p => {
            const name = path.basename(p);
            return name === '16x16.png' || name === '32x32.png' || name === '48x48.png';
        });

        if (icoInputs.length > 0) {
            try {
                const icoBuffer = await pngToIco(icoInputs);
                fs.writeFileSync(path.join(jobDir, 'favicon.ico'), icoBuffer);
            } catch (icoErr) {
                console.warn('ICO generation skipped or failed:', icoErr.message);
            }
        }

        // Archive into ZIP file
        const zipPath = path.join(downloadsDir, `${jobId}.zip`);
        const output = fs.createWriteStream(zipPath);
        const archive = archiver('zip', { zlib: { level: 9 } });

        output.on('close', () => {
            // Safely clean up raw uploaded image
            safeUnlink(inputPath);
            
            // Clean up temporary individual job folder asynchronously without locking thread
            setTimeout(() => {
                fs.rm(jobDir, { recursive: true, force: true }, (err) => {
                    if (err) console.warn('[Windows Safe] Clean up postponed for temp folder:', jobDir);
                });
            }, 1500);

            res.json({
                success: true,
                downloadUrl: `/download/${jobId}.zip`
            });
        });

        archive.on('error', (err) => { throw err; });
        archive.pipe(output);
        archive.directory(jobDir, false);
        await archive.finalize();

    } catch (err) {
        console.error('File generation error:', err);
        safeUnlink(inputPath);
        setTimeout(() => {
            fs.rm(jobDir, { recursive: true, force: true }, () => {});
        }, 1500);
        res.status(500).json({ error: 'An error occurred during file creation.' });
    }
});

// 3. Download ZIP endpoint
app.get('/download/:zipFile', (req, res) => {
    const zipFile = req.params.zipFile;
    const filePath = path.join(downloadsDir, zipFile);

    if (fs.existsSync(filePath)) {
        res.download(filePath, 'icons-package.zip', (err) => {
            if (!err) {
                // Safely delete ZIP from server after download complete
                safeUnlink(filePath);
            }
        });
    } else {
        res.status(404).send('Download file not found.');
    }
});

app.listen(PORT, () => {
    console.log(`========================================`);
    console.log(`🚀 Icon Maker Server running on http://localhost:${PORT}`);
    console.log(`========================================`);
});