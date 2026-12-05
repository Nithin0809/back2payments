import type {ButtonHTMLAttributes} from "react";import {cn} from "@/lib/utils";
type Props=ButtonHTMLAttributes<HTMLButtonElement>&{variant?:"default"|"outline"|"ghost";size?:"default"|"sm"};
export function Button({className,variant="default",size="default",...props}:Props){return <button className={cn("btn",variant==="default"&&"btn-primary",size==="sm"&&"btn-sm",className)} {...props}/>}
