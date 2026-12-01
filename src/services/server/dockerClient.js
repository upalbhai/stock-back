import fs from "fs/promises";
import http from "http";

const DOCKER_SOCKET_PATH = "/var/run/docker.sock";
const STOCK_COMPOSE_PROJECT = "stock-inventory";

function isStockContainer(container) {
  const project = container?.Labels?.["com.docker.compose.project"];
  if (project === STOCK_COMPOSE_PROJECT) return true;
  const names = container?.Names || [];
  return names.some((n) => n.startsWith("/stock-"));
}

async function hasDockerSocket() {
  try {
    await fs.access(DOCKER_SOCKET_PATH);
    return true;
  } catch {
    return false;
  }
}

function dockerRequest(method, path) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath: DOCKER_SOCKET_PATH,
        path,
        method,
        timeout: 8000
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let parsed = null;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch {
            parsed = raw;
          }
          if (res.statusCode >= 200 && res.statusCode < 300) {
            resolve(parsed);
          } else {
            const msg = parsed?.message || `Docker API error (${res.statusCode})`;
            reject(new Error(msg));
          }
        });
      }
    );

    req.on("timeout", () => {
      req.destroy(new Error("Docker socket request timed out"));
    });
    req.on("error", reject);
    req.end();
  });
}

/**
 * Inspects Docker strictly for `stock-inventory` / `stock-*` containers and dangling (<none>) images.
 * Containers belonging to other projects on the same VPS (e.g. denshe, account management) are never exposed for mutation.
 */
export async function getScopedDockerInfo() {
  const socketAvailable = await hasDockerSocket();
  if (!socketAvailable) {
    return {
      available: false,
      reason: "Docker socket is not mounted inside this container (isolated mode).",
      stockContainers: [],
      stoppedStockCount: 0,
      danglingImagesCount: 0,
      danglingImagesBytes: 0,
      otherProjectsProtectedCount: 0
    };
  }

  try {
    const [allContainers, danglingImages] = await Promise.all([
      dockerRequest("GET", "/containers/json?all=1"),
      dockerRequest(
        "GET",
        `/images/json?filters=${encodeURIComponent(JSON.stringify({ dangling: ["true"] }))}`
      )
    ]);

    const stockContainers = [];
    let otherProjectsProtectedCount = 0;

    for (const c of Array.isArray(allContainers) ? allContainers : []) {
      if (isStockContainer(c)) {
        stockContainers.push({
          id: String(c.Id || "").slice(0, 12),
          name: (c.Names?.[0] || "").replace(/^\//, ""),
          image: c.Image || "",
          state: c.State || "unknown",
          status: c.Status || ""
        });
      } else {
        otherProjectsProtectedCount += 1;
      }
    }

    const stoppedStockCount = stockContainers.filter((c) => c.state !== "running").length;
    const danglingList = Array.isArray(danglingImages) ? danglingImages : [];
    const danglingImagesBytes = danglingList.reduce((sum, img) => sum + Number(img.Size || 0), 0);

    return {
      available: true,
      stockContainers,
      stoppedStockCount,
      danglingImagesCount: danglingList.length,
      danglingImagesBytes,
      otherProjectsProtectedCount
    };
  } catch (err) {
    return {
      available: false,
      reason: `Docker socket inaccessible: ${err.message}`,
      stockContainers: [],
      stoppedStockCount: 0,
      danglingImagesCount: 0,
      danglingImagesBytes: 0,
      otherProjectsProtectedCount: 0
    };
  }
}

/**
 * Safely deletes ONLY stopped `stock-inventory` / `stock-*` containers and dangling (<none>) images.
 * Never runs volume prune, never stops running containers, and never touches other projects.
 */
export async function cleanupScopedDockerResources() {
  const socketAvailable = await hasDockerSocket();
  if (!socketAvailable) {
    const err = new Error(
      "Docker socket is not mounted in this container. Run project-scoped cleanup directly on the VPS SSH terminal."
    );
    err.statusCode = 400;
    throw err;
  }

  const allContainers = await dockerRequest("GET", "/containers/json?all=1");
  const stoppedStock = (Array.isArray(allContainers) ? allContainers : []).filter(
    (c) => isStockContainer(c) && c.State !== "running"
  );

  let removedContainers = 0;
  for (const c of stoppedStock) {
    try {
      await dockerRequest("DELETE", `/containers/${c.Id}`);
      removedContainers += 1;
    } catch {
      // skip if container disappeared or locked
    }
  }

  // Only prune untagged dangling (<none>) images — keeps all named/tagged images of other projects intact
  const pruneResult = await dockerRequest(
    "POST",
    `/images/prune?filters=${encodeURIComponent(JSON.stringify({ dangling: ["true"] }))}`
  );

  return {
    removedContainers,
    removedImagesCount: Array.isArray(pruneResult?.ImagesDeleted) ? pruneResult.ImagesDeleted.length : 0,
    spaceReclaimedBytes: Number(pruneResult?.SpaceReclaimed || 0)
  };
}
