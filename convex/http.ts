import { httpRouter } from "convex/server";
import { auth } from "./auth";
import { ingestHealthHttp } from "./publicIngestion";

const http = httpRouter();

auth.addHttpRoutes(http);

http.route({
	path: "/public/health-ingest",
	method: "POST",
	handler: ingestHealthHttp,
});

export default http;
