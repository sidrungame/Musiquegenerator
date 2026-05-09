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
// INIT DOSSIER TEMP
// =========================

if (!fs.existsSync("./temp")) {
    fs.mkdirSync("./temp");
}

// =========================
// ID GENERATION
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
// MUSICFUL API CALL
// =========================

async function generateMusic(paroles, titre, style, genre) {

    const instrumental = paroles.trim() === "" ? 1 : 0;

    console.log("➡ Création tâche Musicful...");

    let createResponse;

    try {
        createResponse = await axios.post(
            "https://api.musicful.ai/v1/music/generate",
            {
                action: "auto",
                title: titre,
                style: style,
                lyrics: paroles,
                instrumental: instrumental,
                gender: genre,
                mv: "MFV2.0"
            },
            {
                headers: {
                    "x-api-key": process.env.MUSICFUL_API_KEY,
                    "Content-Type": "application/json"
                },
                timeout: 60000
            }
        );
    } catch (err) {
        throw {
            step: "CREATE_TASK",
            status: err.response?.status || null,
            data: err.response?.data || err.message
        };
    }

    console.log("Réponse création :", createResponse.data);

    const taskId =
        createResponse.data?.id ||
        createResponse.data?.taskId ||
        createResponse.data?.task_id;

    if (!taskId) {
        throw {
            step: "TASK_ID_MISSING",
            data: createResponse.data
        };
    }

    console.log("Task ID :", taskId);

    // =========================
    // POLLING RESULT
    // =========================

    for (let i = 0; i < 120; i++) {

        await sleep(5000);

        let statusResponse;

        try {
            statusResponse = await axios.get(
                "https://api.musicful.ai/v1/music/tasks",
                {
                    headers: {
                        "x-api-key": process.env.MUSICFUL_API_KEY
                    },
                    params: { ids: taskId },
                    timeout: 30000
                }
            );
        } catch (err) {
            throw {
                step: "GET_TASK",
                status: err.response?.status || null,
                data: err.response?.data || err.message
            };
        }

        const task =
            statusResponse.data?.[0] ||
            statusResponse.data?.data?.[0];

        console.log("Task status:", task);

        if (!task) continue;

        if (task.audio_url) {
            return task.audio_url;
        }

        if (task.status === 3) {
            throw {
                step: "GENERATION_FAILED",
                data: task
            };
        }
    }

    throw {
        step: "TIMEOUT",
        data: "Music generation took too long"
    };
}

// =========================
// DOWNLOAD MP3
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

            console.log({
                paroles,
                titre,
                style,
                genre
            });

            const audioUrl = await generateMusic(
                paroles || "",
                titre || "Sans titre",
                style || "pop",
                genre || "male"
            );

            const id = generateId();

            const filePath = path.join(__dirname, "temp", `${id}.mp3`);

            await downloadFile(audioUrl, filePath);

            downloads.set(id, filePath);

            const url = `${process.env.BASE_URL}/download/${id}`;

            ws.send(`validé, télécharger ici "${url}"`);

        } catch (err) {

            console.log("===== ERREUR DEBUG =====");
            console.log(JSON.stringify(err, null, 2));

            ws.send(
                `erreur: ${JSON.stringify(err.data || err.message)} code d'erreur: ${err.status || err.step || "UNKNOWN"}`
            );
        }
    });
});

// =========================
// DOWNLOAD ENDPOINT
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
// START SERVER
// =========================

server.listen(PORT, () => {
    console.log(`Serveur lancé sur ${PORT}`);
});
