import useSWR from "swr";

import { getHealth } from "@/api/health";

export const useHealth = () => useSWR("health", getHealth);
