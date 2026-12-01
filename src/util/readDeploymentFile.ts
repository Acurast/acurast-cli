import fs from 'fs'
import type { AcurastDeployment } from '@acurast/sdk/types'
import { ACURAST_DEPLOYMENTS_PATH } from '../constants.js'

/** The record `acurast deploy` stored for this deployment id, if this folder deployed it. */
export const readDeploymentFile = (
  deploymentId: number
): AcurastDeployment | undefined => {
  try {
    const deploymentFilename = fs
      .readdirSync(ACURAST_DEPLOYMENTS_PATH)
      .find((f) => f.endsWith(`-${deploymentId}.json`))
    if (deploymentFilename) {
      return JSON.parse(
        fs.readFileSync(
          `${ACURAST_DEPLOYMENTS_PATH}/${deploymentFilename}`,
          'utf8'
        )
      )
    }
  } catch {
    // Directory may not exist yet
  }
  return undefined
}
