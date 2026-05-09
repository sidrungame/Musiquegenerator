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

const wss = new WebSocket.Server({
    server
});

const PORT = process.env.PORT || 3000;

const downloads = new Map();

if (!fs.existsSync("./temp")) {
    fs.mkdirSync("./temp");
}

function generateId() {

    return crypto
        .randomBytes(16)
        .toString("hex");
}

function sleep(ms) {

    return new Promise(resolve => {
        setTimeout(resolve, ms);
    });
}

// ====================================
// GENERATION MUSICFUL
// ====================================

async function generateMusic(
    paroles,
    titre,
    style,
    genre
) {

    const instrumental =
        paroles.trim() === "" ? 1 : 0;

    console.log("Création tâche Musicful...");

    const createResponse = await axios.post(
        "https://api.musicful.ai/v1/music/generate",
        {
            action: "auto",
            style: style,
            instrumental: instrumental,
            gender: genre,
            mv: "MFV2.0",

            // uniquement si présentes
            ...(titre
                ? { title: titre }
                : {}),

            ...(paroles
                ? { lyrics: paroles }
                : {})
        },
        {
            headers: {
                "x-api-key":
                    process.env.MUSICFUL_API_KEY,
                "Content-Type":
                    "application/json"
            },
            timeout: 60000
        }
    );

    console.log(
        "Réponse création :"
    );

    console.log(
        JSON.stringify(
            createResponse.data,
            null,
            2
        )
    );

    // ====================================
    // RECUPERATION TASK ID
    // ====================================

    let taskId = null;

    if (typeof createResponse.data === "string") {

        taskId = createResponse.data;

    } else {

        taskId =
            createResponse.data.id ||
            createResponse.data.taskId ||
            createResponse.data.task_id ||
            createResponse.data.data?.id;
    }

    if (!taskId) {

        throw new Error(
            "Task ID introuvable"
        );
    }

    console.log(
        "Task ID :",
        taskId
    );

    // ====================================
    // ATTENTE GENERATION
    // ====================================

    for (let i = 0; i < 120; i++) {

        console.log(
            `Vérification ${i + 1}/120`
        );

        await sleep(5000);

        const statusResponse =
            await axios.get(
                "https://api.musicful.ai/v1/music/tasks",
                {
                    headers: {
                        "x-api-key":
                            process.env.MUSICFUL_API_KEY
                    },
                    params: {
                        ids: taskId
                    },
                    timeout: 30000
                }
            );

        console.log(
            JSON.stringify(
                statusResponse.data,
                null,
                2
            )
        );

        let task = null;

        if (
            Array.isArray(
                statusResponse.data
            )
        ) {

            task =
                statusResponse.data[0];

        } else if (
            statusResponse.data.data
        ) {

            task =
                statusResponse.data.data[0];
        }

        if (!task) {

            console.log(
                "Task non trouvée"
            );

            continue;
        }

        console.log(
            "Status :",
            task.status
        );

        // SUCCESS
        if (
            task.audio_url
        ) {

            console.log(
                "Audio prêt !"
            );

            return task.audio_url;
        }

        // FAILED
        if (
            task.status === 3
        ) {

            throw new Error(
                task.fail_reason ||
                "Erreur génération Musicful"
            );
        }
    }

    throw new Error(
        "Timeout génération"
    );
}

// ====================================
// TELECHARGEMENT MP3
// ====================================

async function downloadFile(
    url,
    outputPath
) {

    console.log(
        "Téléchargement MP3..."
    );

    const response = await axios({
        method: "GET",
        url: url,
        responseType: "stream",
        timeout: 120000
    });

    const writer =
        fs.createWriteStream(
            outputPath
        );

    response.data.pipe(writer);

    return new Promise(
        (resolve, reject) => {

            writer.on(
                "finish",
                resolve
            );

            writer.on(
                "error",
                reject
            );
        }
    );
}

// ====================================
// WEBSOCKET
// ====================================

wss.on(
    "connection",
    (ws) => {

        console.log(
            "Client connecté"
        );

        ws.on(
            "message",
            async (message) => {

                try {

                    const msg =
                        message.toString();

                    console.log(
                        "Message reçu :",
                        msg
                    );

                    // FORMAT :
                    // CM|paroles/titre/style/genre

                    if (
                        !msg.startsWith(
                            "CM|"
                        )
                    ) {

                        ws.send(
                            "commande invalide"
                        );

                        return;
                    }

                    ws.send(
                        "patientez"
                    );

                    const data =
                        msg.substring(3);

                    const parts =
                        data.split("/");

                    const paroles =
                        parts[0] || "";

                    const titre =
                        parts[1] ||
                        "Sans titre";

                    const style =
                        parts[2] ||
                        "pop";

                    const genre =
                        parts[3] ||
                        "male";

                    console.log({
                        paroles,
                        titre,
                        style,
                        genre
                    });

                    // ==================
                    // GENERATION
                    // ==================

                    const audioUrl =
                        await generateMusic(
                            paroles,
                            titre,
                            style,
                            genre
                        );

                    console.log(
                        "Audio URL :",
                        audioUrl
                    );

                    // ==================
                    // SAUVEGARDE MP3
                    // ==================

                    const id =
                        generateId();

                    const filePath =
                        path.join(
                            __dirname,
                            "temp",
                            `${id}.mp3`
                        );

                    await downloadFile(
                        audioUrl,
                        filePath
                    );

                    downloads.set(
                        id,
                        filePath
                    );

                    const downloadUrl =
                        `${process.env.BASE_URL}/download/${id}`;

                    ws.send(
                        `validé, télécharger ici "${downloadUrl}"`
                    );

                } catch (err) {

                    console.log(
                        "========== ERREUR =========="
                    );

                    if (
                        err.response
                    ) {

                        console.log(
                            "STATUS :",
                            err.response.status
                        );

                        console.log(
                            JSON.stringify(
                                err.response.data,
                                null,
                                2
                            )
                        );

                    } else {

                        console.log(
                            err.message
                        );
                    }

                    ws.send(
                        "erreur lors de la génération"
                    );
                }
            }
        );

        ws.on(
            "close",
            () => {

                console.log(
                    "Client déconnecté"
                );

            }
        );
    }
);

// ====================================
// DOWNLOAD UNIQUE
// ====================================

app.get(
    "/download/:id",
    (req, res) => {

        const id =
            req.params.id;

        if (
            !downloads.has(id)
        ) {

            return res
                .status(404)
                .send(
                    "fichier introuvable"
                );
        }

        const filePath =
            downloads.get(id);

        if (
            !fs.existsSync(
                filePath
            )
        ) {

            downloads.delete(id);

            return res
                .status(404)
                .send(
                    "fichier supprimé"
                );
        }

        res.download(
            filePath,
            `${id}.mp3`,
            () => {

                try {

                    fs.unlinkSync(
                        filePath
                    );

                } catch {}

                downloads.delete(id);

                console.log(
                    "Fichier supprimé"
                );
            }
        );
    }
);

// ====================================
// START
// ====================================

server.listen(
    PORT,
    () => {

        console.log(
            `Serveur lancé sur ${PORT}`
        );

    }
);
