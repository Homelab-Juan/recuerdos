import { httpRouter } from "convex/server";
import { auth } from "./auth";
import { ingestHealthHttp, ingestWorkoutHttp } from "./publicIngestion";

const http = httpRouter();

auth.addHttpRoutes(http);

http.route({
	path: "/public/health-ingest",
	method: "POST",
	handler: ingestHealthHttp,
});

http.route({
	path: "/public/workout-ingest",
	method: "POST",
	handler: ingestWorkoutHttp,
});

export default http;
