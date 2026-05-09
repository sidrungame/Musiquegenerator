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

if (!fs.existsSync("./temp")) {
    fs.mkdirSync("./temp");
}

function generateId() {
    return crypto.randomBytes(16).toString("hex");
}

async function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function generateMusic(paroles, titre, style, genre) {

    // =========================
    // APPEL MUSICFUL
    // =========================

    const response = await axios.post(
        "https://api.musicful.ai/v1/music/generate",
        {
            title: titre,
            prompt: style,
            lyrics: paroles || "",
            gender: genre || "female"
        },
        {
            headers: {
                "x-api-key": process.env.MUSICFUL_API_KEY,
                "Content-Type": "application/json"
            }
        }
    );

    const taskId = response.data.taskId;

    // =========================
    // ATTENTE FIN GENERATION
    // =========================

    let audioUrl = null;

    for (let i = 0; i < 60; i++) {

        await sleep(5000);

        const statusResponse = await axios.get(
            `https://api.musicful.ai/v1/music/result/${taskId}`,
            {
                headers: {
                    "x-api-key": process.env.MUSICFUL_API_KEY
                }
            }
        );

        const data = statusResponse.data;

        if (data.status === "completed") {
            audioUrl = data.audioUrl;
            break;
        }

        if (data.status === "failed") {
            throw new Error("Generation échouée");
        }
    }

    if (!audioUrl) {
        throw new Error("Timeout génération");
    }

    return audioUrl;
}

async function downloadFile(url, outputPath) {

    const response = await axios({
        method: "GET",
        url,
        responseType: "stream"
    });

    const writer = fs.createWriteStream(outputPath);

    response.data.pipe(writer);

    return new Promise((resolve, reject) => {

        writer.on("finish", resolve);
        writer.on("error", reject);

    });
}

wss.on("connection", (ws) => {

    console.log("Client connecté");

    ws.on("message", async (message) => {

        try {

            const msg = message.toString();

            // Format :
            // CM|paroles/titre/style/genre

            if (!msg.startsWith("CM|")) {
                ws.send("commande invalide");
                return;
            }

            ws.send("patientez");

            const data = msg.substring(3);

            const parts = data.split("/");

            const paroles = parts[0] || "";
            const titre = parts[1] || "Sans titre";
            const style = parts[2] || "pop";
            const genre = parts[3] || "female";

            const audioUrl = await generateMusic(
                paroles,
                titre,
                style,
                genre
            );

            const id = generateId();

            const filePath = path.join(
                __dirname,
                "temp",
                `${id}.mp3`
            );

            await downloadFile(audioUrl, filePath);

            downloads.set(id, filePath);

            const url =
                `${process.env.BASE_URL}/download/${id}`;

            ws.send(
                `validé, télécharger ici "${url}"`
            );

        } catch (err) {

            console.error(err);

            ws.send(
                "erreur lors de la génération"
            );
        }
    });

    ws.on("close", () => {
        console.log("Client déconnecté");
    });
});

app.get("/download/:id", async (req, res) => {

    const id = req.params.id;

    if (!downloads.has(id)) {
        return res
            .status(404)
            .send("fichier introuvable");
    }

    const filePath = downloads.get(id);

    if (!fs.existsSync(filePath)) {

        downloads.delete(id);

        return res
            .status(404)
            .send("fichier supprimé");
    }

    res.download(filePath, `${id}.mp3`, (err) => {

        try {

            fs.unlinkSync(filePath);

        } catch {}

        downloads.delete(id);

    });
});

server.listen(PORT, () => {

    console.log(
        `Serveur lancé sur port ${PORT}`
    );

});
