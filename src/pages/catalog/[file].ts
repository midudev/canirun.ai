import type { APIRoute, GetStaticPaths } from "astro"
import { catalogAssets } from "@/lib/catalog-assets"

export const getStaticPaths: GetStaticPaths = () =>
  Object.values(catalogAssets).map(({ file, contentType, body }) => ({
    params: { file },
    props: { contentType, body },
  }))

export const GET: APIRoute = ({ props }) =>
  new Response(props.body, { headers: { "Content-Type": props.contentType } })
