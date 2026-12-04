"use server";
import {specialistStatus,configureSpecialists,testSpecialist} from "../../services/ai/commercialClient.js";
export async function loadCommercialAI(){return specialistStatus()}
export async function saveCommercialAI(keys){return configureSpecialists(keys)}
export async function testCommercialAI(role){return testSpecialist(role)}
