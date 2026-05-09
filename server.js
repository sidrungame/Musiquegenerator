require("dotenv").config();

const express = require("express");
const http = require("http");
const WebSocket = require("ws");
const axios = require("axios");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const cors = require("cors");

const app = express();
app.use(cors());

const server = http.createServer(app);
const wss = new WebSocket.Server({ server });

const PORT = process.env.PORT || 3000;

const downloads = new Map();

// =========================
// TEMP FOLDER
// =========================

if (!fs.existsSync("./temp")) {
    fs.mkdirSync("./temp");
}

// =========================
// ID
// =========================

function generateId() {
    return crypto.randomBytes(16).toString("hex");
}

// =========================
// SLEEP
// =========================

function sleep(ms) {
    return new Promise(r => setTimeout(r, ms));
}

// =========================
// BEATOVEN AI GENERATION
// =========================

async function generateMusic(paroles, titre, style, genre) {

    console.log("➡ Beatoven AI generation...");

    let createResponse;

    try {
        // ⚠️ ADAPTATION STANDARD API (à ajuster selon doc Beatoven)
        createResponse = await axios.post(
            "https://api.beatoven.ai/v1/generate",
            {
                prompt: style || "ambient music",
                title: titre || "Untitled",
                lyrics: paroles || "",
                voice: genre || "none" // male / female / none
            },
            {
                headers: {
                    "Authorization": `Bearer ${process.env.BEATOVEN_API_KEY}`,
                    "Content-Type": "application/json"
                },
                timeout: 60000
            }
        );

    } catch (err) {
        throw {
            step: "CREATE_TASK",
            status: err.response?.status,
            data: err.response?.data || err.message
        };
    }

    console.log("Create response:", createResponse.data);

    const taskId =
        createResponse.data?.id ||
        createResponse.data?.taskId ||
        createResponse.data?.job_id;

    if (!taskId) {
        throw {
            step: "TASK_ID_MISSING",
            data: createResponse.data
        };
    }

    console.log("Task ID:", taskId);

    // =========================
    // POLLING
    // =========================

    for (let i = 0; i < 120; i++) {

        await sleep(5000);

        let statusResponse;

        try {
            statusResponse = await axios.get(
                `https://api.beatoven.ai/v1/task/${taskId}`,
                {
                    headers: {
                        "Authorization": `Bearer ${process.env.BEATOVEN_API_KEY}`
                    },
                    timeout: 30000
                }
            );

        } catch (err) {
            throw {
                step: "GET_TASK",
                status: err.response?.status,
                data: err.response?.data || err.message
            };
        }

        const task = statusResponse.data;

        console.log("Task:", task);

        if (!task) continue;

        if (task.status === "completed" || task.status === "done") {
            return task.audio_url || task.url;
        }

        if (task.status === "failed") {
            throw {
                step: "GENERATION_FAILED",
                data: task
            };
        }
    }

    throw {
        step: "TIMEOUT",
        data: "Beatoven generation timeout"
    };
}

// =========================
// DOWNLOAD
// =========================

async function downloadFile(url, outputPath) {

    const response = await axios({
        method: "GET",
        url,
        responseType: "stream",
        timeout: 120000
    });

    const writer = fs.createWriteStream(outputPath);

    response.data.pipe(writer);

    return new Promise((resolve, reject) => {
        writer.on("finish", resolve);
        writer.on("error", reject);
    });
}

// =========================
// WEBSOCKET
// =========================

wss.on("connection", (ws) => {

    console.log("Client connecté");

    ws.on("message", async (message) => {

        try {

            const msg = message.toString();

            if (!msg.startsWith("CM|")) {
                ws.send("commande invalide");
                return;
            }

            ws.send("patientez");

            const [paroles, titre, style, genre] =
                msg.substring(3).split("/");

            const audioUrl = await generateMusic(
                paroles || "",
                titre || "Sans titre",
                style || "lofi",
                genre || "none"
            );

            const id = generateId();

            const filePath = path.join(__dirname, "temp", `${id}.mp3`);

            await downloadFile(audioUrl, filePath);

            downloads.set(id, filePath);

            const url = `${process.env.BASE_URL}/download/${id}`;

            ws.send(`validé, télécharger ici "${url}"`);

        } catch (err) {

            console.log("===== ERREUR =====");

            console.log(JSON.stringify(err, null, 2));

            ws.send(
                `erreur: ${JSON.stringify(err.data || err.message)} code d'erreur: ${err.status || err.step || "UNKNOWN"}`
            );
        }
    });
});

// =========================
// DOWNLOAD ROUTE
// =========================

app.get("/download/:id", (req, res) => {

    const id = req.params.id;

    if (!downloads.has(id)) {
        return res.status(404).send("fichier introuvable");
    }

    const filePath = downloads.get(id);

    res.download(filePath, `${id}.mp3`, () => {
        try {
            fs.unlinkSync(filePath);
        } catch {}

        downloads.delete(id);
    });
});

// =========================
// START
// =========================

server.listen(PORT, () => {
    console.log(`Serveur lancé sur ${PORT}`);
});
